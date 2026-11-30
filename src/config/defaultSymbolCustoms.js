const { PLACEHOLDER_SYMBOL_CUSTOM } = require('../symbolCustom/logics/PlaceholderSymbolCustom');
const UsdjpyJpyMacroReversalV1 = require('../symbolCustom/logics/UsdjpyJpyMacroReversalV1');
const XauusdVolumeFlowBreakoutNyV1 = require('../symbolCustom/logics/XauusdVolumeFlowBreakoutNyV1');
const XauusdMicrostructureScalpV1 = require('../symbolCustom/logics/XauusdMicrostructureScalpV1');
const XauusdEma50PullbackTrendV1 = require('../symbolCustom/logics/XauusdEma50PullbackTrendV1');
const XauusdVolumeProfileStrategyV1 = require('../symbolCustom/logics/XauusdVolumeProfileStrategyV1');
const XauusdAsiaRangeBreakoutLnNyV1 = require('../symbolCustom/logics/XauusdAsiaRangeBreakoutLnNyV1');
const XauusdLiquidityProbabilityScalpV1 = require('../symbolCustom/logics/XauusdLiquidityProbabilityScalpV1');
const XauusdProbabilityRangeScalperV1 = require('../symbolCustom/logics/XauusdProbabilityRangeScalperV1');
const XauusdBalancedSessionVwapReversionV1 = require('../symbolCustom/logics/XauusdBalancedSessionVwapReversionV1');
const XauusdBullishButterflyDConfirmV1 = require('../symbolCustom/logics/XauusdBullishButterflyDConfirmV1');
const XauusdM15SqueezeExpansionV1 = require('../symbolCustom/logics/XauusdM15SqueezeExpansionV1');
const XauusdM15DonchianTrendBreakoutV1 = require('../symbolCustom/logics/XauusdM15DonchianTrendBreakoutV1');
const XauusdPriorDayCompressionBreakoutV1 = require('../symbolCustom/logics/XauusdPriorDayCompressionBreakoutV1');
const XauusdPriorDayFalseBreakFadeV1 = require('../symbolCustom/logics/XauusdPriorDayFalseBreakFadeV1');
const XauusdLondonOpeningRangeFadeV1 = require('../symbolCustom/logics/XauusdLondonOpeningRangeFadeV1');
const XauusdLondonOpeningRangeBreakoutV1 = require('../symbolCustom/logics/XauusdLondonOpeningRangeBreakoutV1');
const XauusdAsiaReopenGapContinuationV1 = require('../symbolCustom/logics/XauusdAsiaReopenGapContinuationV1');
const XauusdOvernightBullCarryV1 = require('../symbolCustom/logics/XauusdOvernightBullCarryV1');
const XtiusdOilBreakoutRetestV1 = require('../symbolCustom/logics/XtiusdOilBreakoutRetestV1');
const XtiusdOilRegimeComboV2 = require('../symbolCustom/logics/XtiusdOilRegimeComboV2');
const XbrusdOilBreakoutRetestV1 = require('../symbolCustom/logics/XbrusdOilBreakoutRetestV1');
const XbrusdOilLongRetestSessionV2 = require('../symbolCustom/logics/XbrusdOilLongRetestSessionV2');
const XagusdVolTargetTrendV1 = require('../symbolCustom/logics/XagusdVolTargetTrendV1');
const XagusdTrendPullbackContinuationV1 = require('../symbolCustom/logics/XagusdTrendPullbackContinuationV1');
const Us30IndexOpeningRangeMomentumV1 = require('../symbolCustom/logics/Us30IndexOpeningRangeMomentumV1');
const Nas100IndexOpeningRangeMomentumV1 = require('../symbolCustom/logics/Nas100IndexOpeningRangeMomentumV1');
const Nas100IndexOpeningRangeMomentumV2 = require('../symbolCustom/logics/Nas100IndexOpeningRangeMomentumV2');
const Nas100IndexOpeningRangeMomentumV3 = require('../symbolCustom/logics/Nas100IndexOpeningRangeMomentumV3');
const Nas100IndexOpeningRangeMomentumV4 = require('../symbolCustom/logics/Nas100IndexOpeningRangeMomentumV4');
const Nas100TrendPullbackContinuationV1 = require('../symbolCustom/logics/Nas100TrendPullbackContinuationV1');
const Nas100VwapMeanReversionV1 = require('../symbolCustom/logics/Nas100VwapMeanReversionV1');
const Nas100ProbabilityMomentumScalperV1 = require('../symbolCustom/logics/Nas100ProbabilityMomentumScalperV1');
const Us30OpeningRangeFailedBreakoutFadeV1 = require('../symbolCustom/logics/Us30OpeningRangeFailedBreakoutFadeV1');
const Us30OpeningRangeFailedBreakoutFadeV2 = require('../symbolCustom/logics/Us30OpeningRangeFailedBreakoutFadeV2');
const Us30OpeningRangeFailedBreakoutFadeV3 = require('../symbolCustom/logics/Us30OpeningRangeFailedBreakoutFadeV3');
const Us30M15TrendPullbackV1 = require('../symbolCustom/logics/Us30M15TrendPullbackV1');
const Us30ProbabilityRangeScalperV1 = require('../symbolCustom/logics/Us30ProbabilityRangeScalperV1');

const {
  USDJPY_JPY_MACRO_REVERSAL_V1,
  USDJPY_JPY_MACRO_REVERSAL_V1_VERSION,
} = UsdjpyJpyMacroReversalV1;
const {
  XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1,
  XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1_VERSION,
} = XauusdVolumeFlowBreakoutNyV1;
const {
  XAUUSD_MICROSTRUCTURE_SCALP_V1,
  XAUUSD_MICROSTRUCTURE_SCALP_V1_VERSION,
} = XauusdMicrostructureScalpV1;
const {
  XAUUSD_EMA50_PULLBACK_TREND_V1,
  XAUUSD_EMA50_PULLBACK_TREND_V1_VERSION,
} = XauusdEma50PullbackTrendV1;
const {
  XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
  XAUUSD_VOLUME_PROFILE_STRATEGY_V1_VERSION,
} = XauusdVolumeProfileStrategyV1;
const {
  XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
  XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1_VERSION,
} = XauusdAsiaRangeBreakoutLnNyV1;
const {
  XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
  XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION,
} = XauusdLiquidityProbabilityScalpV1;
const {
  XAUUSD_PROBABILITY_RANGE_SCALPER_V1,
  XAUUSD_PROBABILITY_RANGE_SCALPER_V1_VERSION,
} = XauusdProbabilityRangeScalperV1;
const {
  XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
  XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1_VERSION,
} = XauusdBalancedSessionVwapReversionV1;
const {
  XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
  XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1_VERSION,
} = XauusdBullishButterflyDConfirmV1;
const {
  XAUUSD_M15_SQUEEZE_EXPANSION_V1,
  XAUUSD_M15_SQUEEZE_EXPANSION_V1_VERSION,
} = XauusdM15SqueezeExpansionV1;
const {
  XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1,
  XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1_VERSION,
} = XauusdM15DonchianTrendBreakoutV1;
const {
  XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1,
  XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1_VERSION,
} = XauusdPriorDayCompressionBreakoutV1;
const {
  XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1,
  XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1_VERSION,
} = XauusdPriorDayFalseBreakFadeV1;
const {
  XAUUSD_LONDON_OPENING_RANGE_FADE_V1,
  XAUUSD_LONDON_OPENING_RANGE_FADE_V1_VERSION,
} = XauusdLondonOpeningRangeFadeV1;
const {
  XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1,
  XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1_VERSION,
} = XauusdLondonOpeningRangeBreakoutV1;
const {
  XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1,
  XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1_VERSION,
} = XauusdAsiaReopenGapContinuationV1;
const {
  XAUUSD_OVERNIGHT_BULL_CARRY_V1,
  XAUUSD_OVERNIGHT_BULL_CARRY_V1_VERSION,
} = XauusdOvernightBullCarryV1;
const {
  XTIUSD_OIL_BREAKOUT_RETEST_V1,
  XTIUSD_OIL_BREAKOUT_RETEST_V1_VERSION,
} = XtiusdOilBreakoutRetestV1;
const {
  XTIUSD_OIL_REGIME_COMBO_V2,
  XTIUSD_OIL_REGIME_COMBO_V2_VERSION,
} = XtiusdOilRegimeComboV2;
const {
  XBRUSD_OIL_BREAKOUT_RETEST_V1,
  XBRUSD_OIL_BREAKOUT_RETEST_V1_VERSION,
} = XbrusdOilBreakoutRetestV1;
const {
  XBRUSD_OIL_LONG_RETEST_SESSION_V2,
  XBRUSD_OIL_LONG_RETEST_SESSION_V2_VERSION,
} = XbrusdOilLongRetestSessionV2;
const {
  XAGUSD_VOL_TARGET_TREND_V1,
  XAGUSD_VOL_TARGET_TREND_V1_VERSION,
} = XagusdVolTargetTrendV1;
const {
  XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
  XAGUSD_TREND_PULLBACK_CONTINUATION_V1_VERSION,
} = XagusdTrendPullbackContinuationV1;
const {
  US30_INDEX_OPENING_RANGE_MOMENTUM_V1,
  US30_INDEX_OPENING_RANGE_MOMENTUM_V1_VERSION,
} = Us30IndexOpeningRangeMomentumV1;
const {
  NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1,
  NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1_VERSION,
} = Nas100IndexOpeningRangeMomentumV1;
const {
  NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2,
  NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2_VERSION,
} = Nas100IndexOpeningRangeMomentumV2;
const {
  NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
  NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_VERSION,
} = Nas100IndexOpeningRangeMomentumV3;
const {
  NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
  NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_VERSION,
} = Nas100IndexOpeningRangeMomentumV4;
const {
  NAS100_TREND_PULLBACK_CONTINUATION_V1,
  NAS100_TREND_PULLBACK_CONTINUATION_V1_VERSION,
} = Nas100TrendPullbackContinuationV1;
const {
  NAS100_VWAP_MEAN_REVERSION_V1,
  NAS100_VWAP_MEAN_REVERSION_V1_VERSION,
} = Nas100VwapMeanReversionV1;
const {
  NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
  NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION,
} = Nas100ProbabilityMomentumScalperV1;
const {
  US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1,
  US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1_VERSION,
} = Us30OpeningRangeFailedBreakoutFadeV1;
const {
  US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2,
  US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2_VERSION,
} = Us30OpeningRangeFailedBreakoutFadeV2;
const {
  US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3,
  US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3_VERSION,
} = Us30OpeningRangeFailedBreakoutFadeV3;
const {
  US30_M15_TREND_PULLBACK_V1,
  US30_M15_TREND_PULLBACK_V1_VERSION,
} = Us30M15TrendPullbackV1;
const {
  US30_PROBABILITY_RANGE_SCALPER_V1,
  US30_PROBABILITY_RANGE_SCALPER_V1_VERSION,
} = Us30ProbabilityRangeScalperV1;
const usdjpyMacroReversal = new UsdjpyJpyMacroReversalV1();
const xauusdBreakoutNy = new XauusdVolumeFlowBreakoutNyV1();
const xauusdMicrostructureScalp = new XauusdMicrostructureScalpV1();
const xauusdEma50PullbackTrend = new XauusdEma50PullbackTrendV1();
const xauusdVolumeProfileStrategy = new XauusdVolumeProfileStrategyV1();
const xauusdAsiaRangeBreakout = new XauusdAsiaRangeBreakoutLnNyV1();
const xauusdLiquidityProbabilityScalp = new XauusdLiquidityProbabilityScalpV1();
const xauusdProbabilityRangeScalper = new XauusdProbabilityRangeScalperV1();
const xauusdBalancedSessionVwapReversion = new XauusdBalancedSessionVwapReversionV1();
const xauusdBullishButterflyDConfirm = new XauusdBullishButterflyDConfirmV1();
const xauusdM15SqueezeExpansion = new XauusdM15SqueezeExpansionV1();
const xauusdM15DonchianTrendBreakout = new XauusdM15DonchianTrendBreakoutV1();
const xauusdPriorDayCompressionBreakout = new XauusdPriorDayCompressionBreakoutV1();
const xauusdPriorDayFalseBreakFade = new XauusdPriorDayFalseBreakFadeV1();
const xauusdLondonOpeningRangeFade = new XauusdLondonOpeningRangeFadeV1();
const xauusdLondonOpeningRangeBreakout = new XauusdLondonOpeningRangeBreakoutV1();
const xauusdAsiaReopenGapContinuation = new XauusdAsiaReopenGapContinuationV1();
const xauusdOvernightBullCarry = new XauusdOvernightBullCarryV1();
const xtiusdOilRetest = new XtiusdOilBreakoutRetestV1();
const xtiusdOilRegimeCombo = new XtiusdOilRegimeComboV2();
const xbrusdOilRetest = new XbrusdOilBreakoutRetestV1();
const xbrusdOilLongRetestSession = new XbrusdOilLongRetestSessionV2();
const xagusdVolTargetTrend = new XagusdVolTargetTrendV1();
const xagusdTrendPullbackContinuation = new XagusdTrendPullbackContinuationV1();
const us30IndexOpeningRangeMomentum = new Us30IndexOpeningRangeMomentumV1();
const nas100IndexOpeningRangeMomentum = new Nas100IndexOpeningRangeMomentumV1();
const nas100IndexOpeningRangeMomentumV2 = new Nas100IndexOpeningRangeMomentumV2();
const nas100IndexOpeningRangeMomentumV3 = new Nas100IndexOpeningRangeMomentumV3();
const nas100IndexOpeningRangeMomentumV4 = new Nas100IndexOpeningRangeMomentumV4();
const nas100TrendPullbackContinuationV1 = new Nas100TrendPullbackContinuationV1();
const nas100VwapMeanReversionV1 = new Nas100VwapMeanReversionV1();
const nas100ProbabilityMomentumScalperV1 = new Nas100ProbabilityMomentumScalperV1();
const us30OpeningRangeFailedBreakoutFade = new Us30OpeningRangeFailedBreakoutFadeV1();
const us30OpeningRangeFailedBreakoutFadeV2 = new Us30OpeningRangeFailedBreakoutFadeV2();
const us30OpeningRangeFailedBreakoutFadeV3 = new Us30OpeningRangeFailedBreakoutFadeV3();
const us30M15TrendPullbackV1 = new Us30M15TrendPullbackV1();
const us30ProbabilityRangeScalperV1 = new Us30ProbabilityRangeScalperV1();

const GENERIC_SYMBOL_CUSTOM_PARAMETER_SCHEMA = Object.freeze([
  {
    key: 'lookbackBars',
    label: 'Lookback Bars',
    type: 'number',
    defaultValue: 50,
    min: 1,
    step: 1,
  },
  {
    key: 'slAtrMultiplier',
    label: 'SL ATR Multiplier',
    type: 'number',
    defaultValue: 1.5,
    min: 0.1,
    step: 0.1,
  },
  {
    key: 'tpAtrMultiplier',
    label: 'TP ATR Multiplier',
    type: 'number',
    defaultValue: 2,
    min: 0.1,
    step: 0.1,
  },
  {
    key: 'beTriggerR',
    label: 'BE Trigger R',
    type: 'number',
    defaultValue: 1,
    min: 0,
    step: 0.1,
  },
  {
    key: 'maxConsecutiveLosses',
    label: 'Max Consecutive Losses',
    type: 'number',
    defaultValue: 3,
    min: 1,
    step: 1,
  },
]);

const DEFAULT_TIMEFRAMES = Object.freeze({
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '1h',
});

const XAUUSD_VOLUME_FLOW_TIMEFRAMES = Object.freeze({
  setupTimeframe: '5m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
});

const XAUUSD_MICROSTRUCTURE_SCALP_TIMEFRAMES = Object.freeze({
  setupTimeframe: '5m',
  entryTimeframe: '1m',
  higherTimeframe: '15m',
});

const XAUUSD_EMA50_PULLBACK_TREND_TIMEFRAMES = Object.freeze({
  setupTimeframe: '30m',
  entryTimeframe: '30m',
  higherTimeframe: '30m',
});

const XAUUSD_VOLUME_PROFILE_STRATEGY_TIMEFRAMES = Object.freeze({
  setupTimeframe: '5m',
  entryTimeframe: '1m',
  higherTimeframe: '15m',
});

const XAUUSD_ASIA_RANGE_BREAKOUT_TIMEFRAMES = Object.freeze({
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '1h',
});

const XAUUSD_LIQUIDITY_PROBABILITY_SCALP_TIMEFRAMES = Object.freeze({
  setupTimeframe: '5m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
});

const XAUUSD_PROBABILITY_RANGE_SCALPER_TIMEFRAMES = Object.freeze({
  setupTimeframe: '5m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
});

const XAUUSD_BALANCED_SESSION_VWAP_REVERSION_TIMEFRAMES = Object.freeze({
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
});

const XAUUSD_RESEARCH_M15_M5_TIMEFRAMES = Object.freeze({
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
});

const XAUUSD_RESEARCH_M5_TIMEFRAMES = Object.freeze({
  setupTimeframe: '5m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
});

const OIL_BREAKOUT_RETEST_TIMEFRAMES = Object.freeze({
  setupTimeframe: '1h',
  entryTimeframe: '5m',
  higherTimeframe: '4h',
});

const OIL_REGIME_COMBO_H1_M15_TIMEFRAMES = Object.freeze({
  setupTimeframe: '1h',
  entryTimeframe: '15m',
  higherTimeframe: '4h',
});

const OIL_REGIME_COMBO_M15_M5_TIMEFRAMES = Object.freeze({
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '4h',
});

const XAGUSD_VOL_TARGET_TREND_TIMEFRAMES = Object.freeze({
  setupTimeframe: '1h',
  entryTimeframe: '1h',
  higherTimeframe: '4h',
});

const XAGUSD_TREND_PULLBACK_CONTINUATION_TIMEFRAMES = Object.freeze({
  setupTimeframe: '15m',
  entryTimeframe: '15m',
  higherTimeframe: '1h',
});

const INDEX_OPENING_RANGE_MOMENTUM_TIMEFRAMES = Object.freeze({
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '1h',
});

const NAS100_PROBABILITY_MOMENTUM_SCALPER_TIMEFRAMES = Object.freeze({
  setupTimeframe: '5m',
  entryTimeframe: '1m',
  higherTimeframe: '15m',
});

const US30_PROBABILITY_RANGE_SCALPER_TIMEFRAMES = Object.freeze({
  setupTimeframe: '5m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
});

const DEFAULT_SYMBOL_CUSTOM_DRAFTS = Object.freeze([
  {
    symbol: 'USDJPY',
    symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
    displayName: 'USDJPY JPY Macro Reversal V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: USDJPY_JPY_MACRO_REVERSAL_V1_VERSION,
    logicName: USDJPY_JPY_MACRO_REVERSAL_V1,
    registryLogicName: USDJPY_JPY_MACRO_REVERSAL_V1,
    timeframes: DEFAULT_TIMEFRAMES,
    parameterSchema: usdjpyMacroReversal.getDefaultParameterSchema(),
    parameters: usdjpyMacroReversal.getDefaultParameters(),
    hypothesis: 'USDJPY may react strongly to JPY macro repricing, USD rate expectations, Tokyo/London session transitions.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: 'XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1',
    displayName: 'XAUUSD Volume Flow Breakout NY V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1_VERSION,
    logicName: XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1,
    registryLogicName: XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1,
    timeframes: XAUUSD_VOLUME_FLOW_TIMEFRAMES,
    parameterSchema: xauusdBreakoutNy.getDefaultParameterSchema(),
    parameters: xauusdBreakoutNy.getDefaultParameters(),
    hypothesis: 'XAUUSD showed candidate edge in UTC 15-17 New York high-RVOL breakout continuation tests with RVOL 2.8, 2 ATR SL and 5 ATR TP; this draft remains backtest-only until further out-of-sample validation.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
    displayName: 'XAUUSD EMA50 Pullback Trend V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_EMA50_PULLBACK_TREND_V1_VERSION,
    logicName: XAUUSD_EMA50_PULLBACK_TREND_V1,
    registryLogicName: XAUUSD_EMA50_PULLBACK_TREND_V1,
    timeframes: XAUUSD_EMA50_PULLBACK_TREND_TIMEFRAMES,
    parameterSchema: xauusdEma50PullbackTrend.getDefaultParameterSchema(),
    parameters: xauusdEma50PullbackTrend.getDefaultParameters(),
    hypothesis: 'XAUUSD M30 showed a trend-dominant structure over the last year; this draft tests the EMA200/EMA50 trend filter, EMA50 pullback, EMA20 reclaim, RSI50 momentum confirmation, 2 ATR stop, 1.5R target, and 96-bar timeout as a backtest/paper candidate.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1',
    displayName: 'XAUUSD Volume Profile Strategy V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_VOLUME_PROFILE_STRATEGY_V1_VERSION,
    logicName: XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
    registryLogicName: XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
    timeframes: XAUUSD_VOLUME_PROFILE_STRATEGY_TIMEFRAMES,
    parameterSchema: xauusdVolumeProfileStrategy.getDefaultParameterSchema(),
    parameters: xauusdVolumeProfileStrategy.getDefaultParameters(),
    hypothesis: 'XAUUSD M1/M5 short-term XAUUSD Volume Profile SymbolCustom logic: M5 EMA20/EMA50 trend, M1 high-RVOL 8-bar structure breakout, VWAP continuation filter, UTC 01-05 and 15-18 entry sessions, fixed SL/TP at 1:1.5, 30-minute timeout, spread/cooldown/daily trade and consecutive-loss guards. Reversal module is implemented but disabled by default.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: 'XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1',
    displayName: 'XAUUSD Asia Range Breakout London/NY V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1_VERSION,
    logicName: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
    registryLogicName: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
    timeframes: XAUUSD_ASIA_RANGE_BREAKOUT_TIMEFRAMES,
    parameterSchema: xauusdAsiaRangeBreakout.getDefaultParameterSchema(),
    parameters: xauusdAsiaRangeBreakout.getDefaultParameters(),
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.35,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    hypothesis: 'XAUUSD M5 London/New York continuation draft: build the UTC 00-07 Asia range, trade only closed M5 breakouts during UTC 07-12 or 13-18, require body >= 0.4 ATR, breakout buffer 0.1 ATR, Asia range <= 0.8 H1 ATR, M15 momentum confirmation, H1 reverse-trend block, spread/news guards, swing-or-ATR stop, TP1 1.2R and TP2 2R. Draft stays disabled until dedicated MT5 backtest and paper validation pass.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: 'XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1',
    displayName: 'XAUUSD Liquidity Probability Scalp V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION,
    logicName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
    registryLogicName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
    timeframes: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_TIMEFRAMES,
    parameterSchema: xauusdLiquidityProbabilityScalp.getDefaultParameterSchema(),
    parameters: {
      ...xauusdLiquidityProbabilityScalp.getDefaultParameters(),
      enabled: true,
      setupTimeframe: '5m',
      entryTimeframe: '5m',
      higherTimeframe: '15m',
      tpUsd: 3,
      slUsd: 2.5,
      minTpUsd: 2,
      maxTpUsd: 8,
      minSlUsd: 2,
      maxSlUsd: 10,
      minBuyProbability: 0.5,
      minSellProbability: 0.5,
      minProbabilityEdge: 0,
      entryMinProbabilityEdge: 0.12,
        entryMaxAtrToTpRatio: 1.4,
      entryMaxSweepBarsSince: 1,
      entryMaxPostSweepDistanceAtr: 2,
      minCostAdjustedProbability: 0.01,
      costProbabilityBuffer: 0,
      blockStrongReverseTrend: false,
      liquidityLookbackBars: 45,
      swingLookbackBars: 8,
      sweepLookbackBars: 8,
      reclaimMaxBars: 6,
      postSweepMaxDistanceAtr: 3,
      roundNumberStepUsd: 2.5,
      roundNumberToleranceAtr: 0.35,
      minDirectionalCloseRatio: 0.45,
      minReversalBodyToRangeRatio: 0.12,
      minRejectionWickRatio: 0.12,
      entrySessionRangesUtc: [[0, 24]],
        entryDayHourSideRulesUtc: [
          '1_7_BUY',
          '3_7_BUY',
          '4_5_SELL',
          '1_14_BUY',
          '1_15_SELL',
          '2_7_BUY',
          '3_17_BUY',
          '3_9_SELL',
          '4_23_BUY',
          '5_17_BUY',
          '2_1_BUY',
          '3_7_SELL',
      ],
      rejectIfSessionUnavailable: false,
      rejectIfSpreadUnavailable: false,
      blockNewsWindow: false,
      spreadMaxPoints: 80,
      spreadAtrMaxRatio: 0.25,
      maxSpreadAverageMultiple: 3,
      minAtr: 0,
      minAtrToTpRatio: 0,
      maxAtrToTpRatio: 5,
      maxAtrSpikeRatio: 4,
      maxBarsInTrade: 48,
      maxMinutesInTrade: 240,
      breakevenAtTpProgress: 1,
      maxDailyTrades: 30,
      maxDailyLosses: 0,
      maxConsecutiveLosses: 0,
      cooldownBarsAfterAnyExit: 0,
      cooldownBarsAfterSL: 0,
      exitProbabilityFloor: 0.01,
      exitProbabilityEdge: 99,
      debugSignal: false,
    },
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.25,
      maxDailyLossR: 1,
      maxConsecutiveLosses: 2,
    },
      hypothesis: 'XAUUSD M5 probability scalp draft: estimate BUY, SELL, and NO_TRADE probabilities from liquidity sweeps, quick reclaim or rejection, M5/M15 structure, ATR, and spread conditions, then apply post-signal filters for probability edge, ATR/TP, sweep recency, post-sweep distance, and UTC day/hour/side windows. The tuned research profile uses fixed 3 USD TP / 2.5 USD SL, about 1.2:1 TP:SL.',
      designNotes: '2026-07-08 target search required TP:SL about 1.2:1, win rate >=60%, and at least 350 one-year trades. 2026-07-09 robustness pass compared 2025-07-09..2026-07-09 against 2024-07-09..2026-07-09 after the longer window showed overfit risk. Removed weak cross-cycle UTC rules 1_3_BUY, 2_11_SELL, 3_11_BUY, and 4_4_SELL; raised entryMaxAtrToTpRatio from 1.2 to 1.4 to prevent high-volatility months from going silent. Direct runner, strict cost model spread 0.25 + slippage 0.002: one-year 439 trades, win rate 60.36%, PF 1.5208, net PnL 249.37; two-year 1043 trades, win rate 57.14%, PF 1.3307, net PnL 406.42; 2026-02/03 recovered to 7/9 trades. Keep paper/live disabled until forward paper validation confirms robustness.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: 'XAUUSD_PROBABILITY_RANGE_SCALPER_V1',
    displayName: 'XAUUSD Probability Range Scalper V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_PROBABILITY_RANGE_SCALPER_V1_VERSION,
    logicName: XAUUSD_PROBABILITY_RANGE_SCALPER_V1,
    registryLogicName: XAUUSD_PROBABILITY_RANGE_SCALPER_V1,
    timeframes: XAUUSD_PROBABILITY_RANGE_SCALPER_TIMEFRAMES,
    parameterSchema: xauusdProbabilityRangeScalper.getDefaultParameterSchema(),
    parameters: {
      ...xauusdProbabilityRangeScalper.getDefaultParameters(),
      enabled: true,
    },
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
      allowAggressiveMinLot: true,
    },
    hypothesis: 'XAUUSD M5 liquidity-sweep candidates may be made more selective when session VWAP distance, six-bar normalized momentum and ATR regime are evaluated jointly in an auditable US30-style target bucket layer. Accepted rules must come from the recorded research ledger rather than ad hoc runtime learning.',
    designNotes: 'Initial native continuation/reversion and exact six-dimensional bucket searches were negative or too sparse. The two-window target search retained 39 weekday/hour/side plus six-bar-momentum rules with fixed 2.5 USD SL and 1.00R TP. Strict spreadPrice=0.25 plus slippage 0.002 replay: 2025-07-10..2026-07-10 had 386 trades, 66.06% win rate and PF 1.7540; 2024-07-10..2026-07-10 had 872 trades, 65.25% win rate and PF 1.6941. The 0.98R-1.00R neighborhood and spreadPrice=0.35 stress passed both requested windows, but both windows selected the rules, so this remains selection-risk and forward-unverified; paper/live stay disabled.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: 'XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1',
    displayName: 'XAUUSD Balanced Session VWAP Reversion V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1_VERSION,
    logicName: XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
    registryLogicName: XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
    timeframes: XAUUSD_BALANCED_SESSION_VWAP_REVERSION_TIMEFRAMES,
    parameterSchema: xauusdBalancedSessionVwapReversion.getDefaultParameterSchema(),
    parameters: xauusdBalancedSessionVwapReversion.getDefaultParameters(),
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    hypothesis: 'After London or New York has formed a two-sided M5 value area, an ATR-normalized extension that starts reverting on a closed M5 candle may continue toward that session anchored VWAP when the closed M15 path is non-directional.',
    designNotes: 'Independent research draft: no range breakout, liquidity sweep/reclaim, trend pullback, probability score learning, or weekday/hour target bucket. It uses closed M15 balance, anchored session VWAP, M5 deviation and re-entry confirmation, ATR/dispersion/range filters, structure-capped risk, next-bar-open execution, and spread/news guards. Paper/live stay disabled until multi-window, cost-stress, sealed holdout, parity, and forward-paper evidence are recorded.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
    displayName: '[Rejected Research] XAUUSD Bullish Butterfly D-Confirm V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1_VERSION,
    logicName: XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
    registryLogicName: XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
    timeframes: XAUUSD_RESEARCH_M5_TIMEFRAMES,
    parameterSchema: xauusdBullishButterflyDConfirm.getDefaultParameterSchema(),
    parameters: xauusdBullishButterflyDConfirm.getDefaultParameters(),
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    hypothesis: 'A causally confirmed XAUUSD M5 L-H-L-H-L butterfly geometry may identify terminal downside exhaustion when D extends below X, the frozen Fibonacci zones align, and three closed bars recover without making a lower low.',
    designNotes: 'REJECTED_RESEARCH_IDENTITY: the no-outcome pre-code funnel allowed a one-time research implementation, but the frozen next-bar-open replay failed its sequential validation stop. Baseline validation had 5 trades, 1 win, 4 losses, PF 0.477362 and average -0.405293R; stress PF was 0.474311. No parameter rescue is allowed under this identity. Defaults stay disabled; Paper/Live/Allow Live/Primary Live stay false; 2026-07-01 onward remains an unopened reserved holdout.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: XAUUSD_M15_SQUEEZE_EXPANSION_V1,
    displayName: '[Rejected Research] XAUUSD M15 Squeeze Expansion V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_M15_SQUEEZE_EXPANSION_V1_VERSION,
    logicName: XAUUSD_M15_SQUEEZE_EXPANSION_V1,
    registryLogicName: XAUUSD_M15_SQUEEZE_EXPANSION_V1,
    timeframes: XAUUSD_RESEARCH_M15_M5_TIMEFRAMES,
    parameterSchema: xauusdM15SqueezeExpansion.getDefaultParameterSchema(),
    parameters: xauusdM15SqueezeExpansion.getDefaultParameters(),
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    hypothesis: 'A closed-M15 volatility squeeze may expand directionally when a closed M5 candle confirms range escape, momentum and acceptable spread.',
    designNotes: 'REJECTED_RESEARCH_IDENTITY: development events were too sparse and the earlier window had a no-sample failure. The record is exposed only for manual historical replay, reproducibility checks and an adjust-versus-archive decision. It is not promotion evidence; any material adjustment must use a new research identity. Paper and Live remain blocked.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1,
    displayName: '[Rejected Research] XAUUSD M15 Donchian Trend Breakout V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1_VERSION,
    logicName: XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1,
    registryLogicName: XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1,
    timeframes: XAUUSD_RESEARCH_M15_M5_TIMEFRAMES,
    parameterSchema: xauusdM15DonchianTrendBreakout.getDefaultParameterSchema(),
    parameters: xauusdM15DonchianTrendBreakout.getDefaultParameters(),
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    hypothesis: 'A closed-M15 Donchian break aligned with trend and confirmed on closed M5 may capture directional XAUUSD expansion.',
    designNotes: 'REJECTED_RESEARCH_IDENTITY: the recorded baseline profit factor was approximately 0.915 and the family was rejected before holdout. The record is exposed only for manual historical replay, reproducibility checks and an adjust-versus-archive decision. It is not promotion evidence; any material adjustment must use a new research identity. Paper and Live remain blocked.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1,
    displayName: '[Permanent Reject] XAUUSD Prior-Day Compression Breakout V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1_VERSION,
    logicName: XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1,
    registryLogicName: XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1,
    timeframes: XAUUSD_RESEARCH_M15_M5_TIMEFRAMES,
    parameterSchema: xauusdPriorDayCompressionBreakout.getDefaultParameterSchema(),
    parameters: xauusdPriorDayCompressionBreakout.getDefaultParameters(),
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    hypothesis: 'A compressed prior UTC-day range may precede London or New York expansion when a closed M5 candle breaks with adequate range, close location and volume.',
    designNotes: 'REJECTED_RESEARCH_IDENTITY; HOLDOUT_CONSUMED: development train/OOS looked positive, but the frozen one-time holdout failed with profit factor approximately 0.612 and maximum consecutive losses 6. The record is exposed only to reproduce or audit that failure and to support an archive decision. Do not retune this identity against the consumed holdout; any new mechanism must receive a new research identity. Paper and Live remain blocked.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1,
    displayName: '[Rejected Research] XAUUSD Prior-Day False-Break Fade V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1_VERSION,
    logicName: XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1,
    registryLogicName: XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1,
    timeframes: XAUUSD_RESEARCH_M15_M5_TIMEFRAMES,
    parameterSchema: xauusdPriorDayFalseBreakFade.getDefaultParameterSchema(),
    parameters: xauusdPriorDayFalseBreakFade.getDefaultParameters(),
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    hypothesis: 'A closed-M5 rejection back inside a compressed prior UTC-day boundary may fade a failed break when wick, close-location, volume and spread filters align.',
    designNotes: 'REJECTED_RESEARCH_IDENTITY: the recorded baseline profit factor was approximately 0.761 and the family was rejected before holdout. The record is exposed only for manual historical replay, reproducibility checks and an adjust-versus-archive decision. It is not promotion evidence; any material adjustment must use a new research identity. Paper and Live remain blocked.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: XAUUSD_LONDON_OPENING_RANGE_FADE_V1,
    displayName: '[Rejected Research] XAUUSD London Opening-Range Fade V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_LONDON_OPENING_RANGE_FADE_V1_VERSION,
    logicName: XAUUSD_LONDON_OPENING_RANGE_FADE_V1,
    registryLogicName: XAUUSD_LONDON_OPENING_RANGE_FADE_V1,
    timeframes: XAUUSD_RESEARCH_M15_M5_TIMEFRAMES,
    parameterSchema: xauusdLondonOpeningRangeFade.getDefaultParameterSchema(),
    parameters: xauusdLondonOpeningRangeFade.getDefaultParameters(),
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    hypothesis: 'A DST-aware London opening-range false break may revert when a closed M5 rejection returns inside the range under bounded volatility and spread.',
    designNotes: 'REJECTED_RESEARCH_IDENTITY: the recorded baseline profit factor was approximately 0.739 and the family was rejected before holdout. The record is exposed only for manual historical replay, reproducibility checks and an adjust-versus-archive decision. It is not promotion evidence; any material adjustment must use a new research identity. Paper and Live remain blocked.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1,
    displayName: '[Rejected Research] XAUUSD London Opening-Range Breakout V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1_VERSION,
    logicName: XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1,
    registryLogicName: XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1,
    timeframes: XAUUSD_RESEARCH_M15_M5_TIMEFRAMES,
    parameterSchema: xauusdLondonOpeningRangeBreakout.getDefaultParameterSchema(),
    parameters: xauusdLondonOpeningRangeBreakout.getDefaultParameters(),
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    hypothesis: 'A DST-aware London opening-range escape may continue when a closed M5 breakout has adequate close location, volume, range and acceptable spread.',
    designNotes: 'REJECTED_RESEARCH_IDENTITY: the recorded baseline profit factor was approximately 0.954 and the family was rejected before holdout. The record is exposed only for manual historical replay, reproducibility checks and an adjust-versus-archive decision. It is not promotion evidence; any material adjustment must use a new research identity. Paper and Live remain blocked.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1,
    displayName: '[Rejected Research] XAUUSD Asia Reopen Gap Continuation V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1_VERSION,
    logicName: XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1,
    registryLogicName: XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1,
    timeframes: XAUUSD_RESEARCH_M5_TIMEFRAMES,
    parameterSchema: xauusdAsiaReopenGapContinuation.getDefaultParameterSchema(),
    parameters: xauusdAsiaReopenGapContinuation.getDefaultParameters(),
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    hypothesis: 'A positive Thursday/Friday Asia reopen gap may continue after delayed closed-M5 confirmation when volatility, momentum and spread remain acceptable.',
    designNotes: 'REJECTED_RESEARCH_IDENTITY: iteration 2 recorded 103 baseline trades with profit factor approximately 1.12, but training and OOS direction changed materially across regimes. The record is exposed only for manual historical replay, reproducibility checks and an adjust-versus-archive decision. It is not promotion evidence; any material adjustment must use a new research identity. Paper and Live remain blocked.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: XAUUSD_OVERNIGHT_BULL_CARRY_V1,
    displayName: '[Permanent Reject] XAUUSD Overnight Bull Carry V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_OVERNIGHT_BULL_CARRY_V1_VERSION,
    logicName: XAUUSD_OVERNIGHT_BULL_CARRY_V1,
    registryLogicName: XAUUSD_OVERNIGHT_BULL_CARRY_V1,
    timeframes: XAUUSD_RESEARCH_M5_TIMEFRAMES,
    parameterSchema: xauusdOvernightBullCarry.getDefaultParameterSchema(),
    parameters: xauusdOvernightBullCarry.getDefaultParameters(),
    riskConfig: {
      riskWeight: null,
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    hypothesis: 'Scheduled overnight XAUUSD long carry may persist when positive 24-hour momentum and a broad bullish EMA stack identify a supportive regime.',
    designNotes: 'REJECTED_RESEARCH_IDENTITY; HOLDOUT_CONSUMED: the frozen candidate passed development training/folds but failed the one-time holdout (PF 1.120236), full-window PF gate (1.497065), recent PF gate (1.192933) and broker minimum-lot risk checks. The record is exposed only to reproduce or audit that failure and to support an archive decision. Do not retune this identity against the consumed holdout; any new mechanism must receive a new research identity. Paper and Live remain blocked.',
  },
  {
    symbol: 'XAUUSD',
    symbolCustomName: 'XAUUSD_MICROSTRUCTURE_SCALP_V1',
    displayName: 'XAUUSD Microstructure Scalp V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAUUSD_MICROSTRUCTURE_SCALP_V1_VERSION,
    logicName: XAUUSD_MICROSTRUCTURE_SCALP_V1,
    registryLogicName: XAUUSD_MICROSTRUCTURE_SCALP_V1,
    timeframes: XAUUSD_MICROSTRUCTURE_SCALP_TIMEFRAMES,
    parameterSchema: xauusdMicrostructureScalp.getDefaultParameterSchema(),
    parameters: xauusdMicrostructureScalp.getDefaultParameters(),
    hypothesis: 'XAUUSD microstructure-inspired scalping draft using M5/M15 direction filters with M1/tick-proxy order-flow evidence, spread/ATR filters, fixed SL/TP, timeout, cooldown, and local loss guards. Default parameters keep logic disabled until explicitly enabled for backtest/paper validation.',
  },
  {
    symbol: 'XTIUSD',
    symbolCustomName: 'XTIUSD_OIL_BREAKOUT_RETEST_V1',
    displayName: 'XTIUSD Oil Breakout Retest V1',
    status: 'paper_testing',
    paperEnabled: true,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XTIUSD_OIL_BREAKOUT_RETEST_V1_VERSION,
    logicName: XTIUSD_OIL_BREAKOUT_RETEST_V1,
    registryLogicName: XTIUSD_OIL_BREAKOUT_RETEST_V1,
    timeframes: OIL_BREAKOUT_RETEST_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
    },
    parameterSchema: xtiusdOilRetest.getDefaultParameterSchema(),
    parameters: {
      ...xtiusdOilRetest.getDefaultParameters(),
      allowedUtcHours: '7,8,9,13,15,17',
      maxDailyLosses: 1,
      minConfidence: 0.68,
    },
    hypothesis: 'XTIUSD old Breakout follow-up losses showed oil continuation needs retest confirmation, session filtering, and daily guardrails. This paper-testing candidate keeps only UTC 7,8,9,13,15,17, with maxDailyLosses=1 and minConfidence=0.68. Live remains disabled until forward paper evidence confirms the filtered edge.',
    designNotes: '2026-06-15 closed-candle validation found a positive but not live-ready XTIUSD oil breakout-retest edge. Initial conservative candidate used maxDailyLosses=1 and minConfidence=0.68. 2026-06-16 half-year diagnostics showed the broad-hour version still had a losing 2025_H1 segment: 56 trades, net -2.0568, PF 0.9515, avgR -0.0276, maxCL 6, with persistent weakness in UTC 10/18 and recent weakness in 14/16. Filtered paper candidate keeps UTC 7,8,9,13,15,17. Filtered replay at 0.25% risk: full 2025-01-01..2026-06-05 113 trades, net +40.5019, PF 1.5739, avgR +0.2778, maxDD 11.4601, maxCL 4; recent six months 40 trades, net +29.4753, PF 2.5141, avgR +0.5751, maxCL 3; 2025_H1 39 trades, net +6.8674, PF 1.2613; 2025_H2 42 trades, net +14.6571, PF 1.5752; 2026_H1 30 trades, net +20.5943, PF 2.3398. Promote/keep only as paper_testing; liveEnabled/allowLive/isPrimaryLive remain false pending forward paper sample.',
  },
  {
    symbol: 'XTIUSD',
    symbolCustomName: 'XTIUSD_OIL_REGIME_COMBO_V2_H1_M15',
    displayName: 'XTIUSD Oil Regime Combo V2 H1/M15',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XTIUSD_OIL_REGIME_COMBO_V2_VERSION,
    logicName: XTIUSD_OIL_REGIME_COMBO_V2,
    registryLogicName: XTIUSD_OIL_REGIME_COMBO_V2,
    timeframes: OIL_REGIME_COMBO_H1_M15_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.3,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    parameterSchema: xtiusdOilRegimeCombo.getDefaultParameterSchema(),
    parameters: {
      ...xtiusdOilRegimeCombo.getDefaultParameters(),
      timeframeMode: 'H1_M15',
      setupTimeframe: '1h',
      entryTimeframe: '15m',
      higherTimeframe: '4h',
    },
    hypothesis: 'XTIUSD crude oil may need a regime manager before individual entries. This draft enables H4 trend plus M15 pullback and New York opening-range breakout only when H1 trend conditions are active, while weekly EIA inventory windows are avoided with America/New_York time conversion.',
    designNotes: 'Draft created for backtest comparison against the faster M15/M5 variant. It keeps live disabled, uses broker min-lot compatible sizing through the existing backtest/execution layer, and defaults to conservative EIA avoidance rather than event-second trading.',
  },
  {
    symbol: 'XTIUSD',
    symbolCustomName: 'XTIUSD_OIL_REGIME_COMBO_V2_M15_M5',
    displayName: 'XTIUSD Oil Regime Combo V2 M15/M5',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XTIUSD_OIL_REGIME_COMBO_V2_VERSION,
    logicName: XTIUSD_OIL_REGIME_COMBO_V2,
    registryLogicName: XTIUSD_OIL_REGIME_COMBO_V2,
    timeframes: OIL_REGIME_COMBO_M15_M5_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.3,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    parameterSchema: xtiusdOilRegimeCombo.getDefaultParameterSchema(),
    parameters: {
      ...xtiusdOilRegimeCombo.getDefaultParameters(),
      timeframeMode: 'M15_M5',
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '4h',
    },
    hypothesis: 'This faster XTIUSD draft tests whether M15 regime/trigger context with M5 execution captures more liquid New York crude oil movement than the slower H1/M15 profile without overtrading noisy periods.',
    designNotes: 'Uses the same XTIUSD Oil Regime Combo V2 logic as H1/M15, but derives an H1 regime from M15 setup candles and executes New York opening-range breakouts on M5. Keep as draft until side-by-side backtests show an edge.',
  },
  {
    symbol: 'XBRUSD',
    symbolCustomName: 'XBRUSD_OIL_BREAKOUT_RETEST_V1',
    displayName: 'XBRUSD Oil Breakout Retest V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XBRUSD_OIL_BREAKOUT_RETEST_V1_VERSION,
    logicName: XBRUSD_OIL_BREAKOUT_RETEST_V1,
    registryLogicName: XBRUSD_OIL_BREAKOUT_RETEST_V1,
    timeframes: OIL_BREAKOUT_RETEST_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
    },
    parameterSchema: xbrusdOilRetest.getDefaultParameterSchema(),
    parameters: xbrusdOilRetest.getDefaultParameters(),
    hypothesis: 'XBRUSD oil breakout-retest V1 is retained as a draft/backtest reference for comparing the original Brent breakout-retest logic against the filtered V2 long-only session candidate. It remains paper/live disabled by default.',
    designNotes: 'Registered so historical V1 logic can be selected and backtested through SymbolCustom UI/API. Do not promote automatically; V2 remains the safer paper-testing candidate.',
  },
  {
    symbol: 'XBRUSD',
    symbolCustomName: 'XBRUSD_OIL_LONG_RETEST_SESSION_V2',
    displayName: 'XBRUSD Oil Long Retest Session V2',
    status: 'paper_testing',
    paperEnabled: true,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XBRUSD_OIL_LONG_RETEST_SESSION_V2_VERSION,
    logicName: XBRUSD_OIL_LONG_RETEST_SESSION_V2,
    registryLogicName: XBRUSD_OIL_LONG_RETEST_SESSION_V2,
    timeframes: OIL_BREAKOUT_RETEST_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
    },
    parameterSchema: xbrusdOilLongRetestSession.getDefaultParameterSchema(),
    parameters: xbrusdOilLongRetestSession.getDefaultParameters(),
    hypothesis: 'XBRUSD V1 oil breakout-retest failed because short-side and late/early weak-hour exposure overwhelmed the edge. This V2 keeps only the observed Brent long retest session pocket: BUY-only after confirmed oil breakout retest in UTC 8,9,16,17, with one daily loss. It is paper-testing only; live remains disabled until forward sample size and walk-forward stability improve.',
    designNotes: '2026-06-16 diagnostics of archived XBRUSD_OIL_BREAKOUT_RETEST_V1 candidate 1: full 2025-01-01..2026-06-05 was negative overall (157 trades, net -45.8656 at 1% default risk, PF 0.8942). Losses concentrated in SELL (-47.0574 net) and UTC hours 18/13/10. A BUY-only filtered session test using UTC 8,9,16,17 improved to 47 trades, PF 1.4068, avgR +0.2172, max consecutive losses 4. V2 default 0.25% risk replay: full net +12.8056, PF 1.4208, maxDD 6.4215; recent six months 22 trades, net +10.2507, PF 1.8030, maxCL 3. Half-year split: 2025_H1 12 trades, net +0.4141, PF 1.0473, avgR +0.0295, maxCL 3; 2025_H2 15 trades, net +5.5922, PF 1.6324, avgR +0.2985, maxCL 4; 2026_H1 20 trades, net +6.7139, PF 1.5296, avgR +0.2689, maxCL 3. Because 2025_H1 is barely positive and total sample is small, promote only to paper_testing for forward observation; liveEnabled/allowLive/isPrimaryLive remain false.',
  },
  {
    symbol: 'XAGUSD',
    symbolCustomName: 'XAGUSD_VOL_TARGET_TREND_V1',
    displayName: 'XAGUSD Vol Target Trend V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAGUSD_VOL_TARGET_TREND_V1_VERSION,
    logicName: XAGUSD_VOL_TARGET_TREND_V1,
    registryLogicName: XAGUSD_VOL_TARGET_TREND_V1,
    timeframes: XAGUSD_VOL_TARGET_TREND_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.5,
    },
    parameterSchema: xagusdVolTargetTrend.getDefaultParameterSchema(),
    parameters: xagusdVolTargetTrend.getDefaultParameters(),
    hypothesis: 'Strict validation found XAGUSD trend candidates had the strongest fixed-parameter edge but still suffered clustered drawdowns. This draft translates time-series momentum and volatility-managed portfolio research into a slower 1h/4h XAGUSD trend-following logic with ATR regime bounds, ATR spike avoidance, breakout confirmation, conservative 0.5% risk, cooldown, and time exits. It stays paper-disabled until dedicated SymbolCustom validation passes.',
  },
  {
    symbol: 'XAGUSD',
    symbolCustomName: 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1',
    displayName: 'XAGUSD Trend Pullback Continuation V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: XAGUSD_TREND_PULLBACK_CONTINUATION_V1_VERSION,
    logicName: XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
    registryLogicName: XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
    timeframes: XAGUSD_TREND_PULLBACK_CONTINUATION_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.5,
      maxConsecutiveLosses: 3,
    },
    parameterSchema: xagusdTrendPullbackContinuation.getDefaultParameterSchema(),
    parameters: xagusdTrendPullbackContinuation.getDefaultParameters(),
    hypothesis: 'XAGUSD often trends in second and third legs after washing back into moving averages. This draft encodes a H1 EMA20/EMA50 + ADX trend filter, M15 pullback to EMA20/EMA50, M15 EMA20 reclaim/rejection entry, spread-normality gate, ATR regime/spike avoidance, 0.5% risk, 3-loss guard, and ATR/EMA management. It remains draft/paper-disabled until MT5-spread validation proves the edge.',
  },
  {
    symbol: 'US30',
    symbolCustomName: 'US30_INDEX_OPENING_RANGE_MOMENTUM_V1',
    displayName: 'US30 Index Opening Range Momentum V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: US30_INDEX_OPENING_RANGE_MOMENTUM_V1_VERSION,
    logicName: US30_INDEX_OPENING_RANGE_MOMENTUM_V1,
    registryLogicName: US30_INDEX_OPENING_RANGE_MOMENTUM_V1,
    timeframes: INDEX_OPENING_RANGE_MOMENTUM_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.35,
    },
    parameterSchema: us30IndexOpeningRangeMomentum.getDefaultParameterSchema(),
    parameters: us30IndexOpeningRangeMomentum.getDefaultParameters(),
    hypothesis: 'US30 generic breakout results were too direction-error prone around headline moves. This draft tests a more selective 15m/5m index opening-range momentum continuation: higher-timeframe EMA alignment, prior-range breakout, minimum body and momentum in ATR units, relative-volume confirmation, spread/ATR cost filter, daily loss guard, cooldown after SL, and time exit. It stays draft/paper-disabled until broad out-of-sample validation proves an edge.',
    designNotes: '2026-06-15 closed-candle validation: strict default screen produced too few losing trades. Relaxed opening-range momentum candidate 7 (all UTC hours, no volume filter, 14-bar breakout) still failed full 2025-2026 validation: 676 trades, net -13.7774, PF 0.9774, maxDD 53.1942, max consecutive losses 11. Treat this US30 logic family as not live-ready; next iteration should use a different US30 thesis rather than more minor parameter tuning.',
  },
  {
    symbol: 'NAS100',
    symbolCustomName: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1',
    displayName: 'NAS100 Index Opening Range Momentum V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1_VERSION,
    logicName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1,
    registryLogicName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1,
    timeframes: INDEX_OPENING_RANGE_MOMENTUM_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
    },
    parameterSchema: nas100IndexOpeningRangeMomentum.getDefaultParameterSchema(),
    parameters: {
      ...nas100IndexOpeningRangeMomentum.getDefaultParameters(),
      allowedUtcHours: [],
      minSignalScore: 55,
      breakoutLookbackBars: 14,
      minRelativeVolume: 0,
      useVolumeFilter: false,
      breakoutBufferAtr: 0.03,
      maxPreBreakoutRangeAtr: 8,
      maxExtensionAtr: 8,
      maxAtrRatio: 4,
      maxAtrSpikeRatio: 5,
      spreadAtrMaxRatio: 0.2,
    },
    hypothesis: 'NAS100 generic breakout behavior needs stronger trend and volatility gating before live consideration. This draft uses the same index opening-range continuation structure as US30 with a stricter score threshold, lower spread tolerance, relative-volume confirmation, ATR-regime bounds, daily loss guard, cooldown after SL, and time exit. It stays draft/paper-disabled until validation proves stable OOS behavior.',
    designNotes: '2026-06-15 closed-candle validation removed an intra-15m lookahead risk. Current best research candidate is broad-hours, no-volume-filter, 14-bar breakout momentum. Full 2025-2026: 868 trades, net +131.8296, PF 1.1576, maxDD 35.2981, max consecutive losses 10. Recent six months: 296 trades, net +42.3126, PF 1.1601. This is only a weak research edge, not live-ready; require OOS/walk-forward, drawdown guard, and paper observation before promotion.',
  },
  {
    symbol: 'NAS100',
    symbolCustomName: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2',
    displayName: 'NAS100 Index Opening Range Momentum V2',
    status: 'paper_testing',
    paperEnabled: true,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2_VERSION,
    logicName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2,
    registryLogicName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2,
    timeframes: INDEX_OPENING_RANGE_MOMENTUM_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
    },
    parameterSchema: nas100IndexOpeningRangeMomentumV2.getDefaultParameterSchema(),
    parameters: nas100IndexOpeningRangeMomentumV2.getDefaultParameters(),
    hypothesis: 'NAS100 V1 was archived because broad opening-range continuation overtraded and loss clusters came from UTC 13-17, especially 14/17. V2 keeps the non-NY continuation hours that held up in closed-candle rework, disables volume over-filtering, and uses a 96-bar post-SL cooldown. It is paper-testing only; live flags remain off until manual review and forward evidence approve it.',
    designNotes: 'Archive rework diagnostics on 2026-06-21 used the existing NAS100 V1 logic with closed-candle-safe data and default instrument spread/slippage. The selected V2 skeleton uses UTC hours 1,3,4,5,6,7,9,18,19,20,21,23, breakoutLookbackBars=14, minSignalScore=55, no volume filter, breakoutBufferAtr=0.03, maxPreBreakoutRangeAtr=8, maxExtensionAtr=8, maxAtrRatio=4, maxAtrSpikeRatio=5, spreadAtrMaxRatio=0.2, cooldownBarsAfterAnyExit=16, cooldownBarsAfterSL=96, maxDailyTrades=0, maxDailyLosses=0, maxConsecutiveLosses=0. Read-only validation on 2025-01-01..2026-06-18: full 392 trades, net +121.8295, PF 1.6018, maxDD 9.6212, maxCL 4; recent 135 trades, net +48.0148, PF 1.7409, maxDD 7.3981, maxCL 4; OOS 2026_H1 126 trades, net +44.8014, PF 1.7537, maxDD 7.3548, maxCL 4; 2025 IS 264 trades, PF 1.5093, maxCL 4. This is a live-candidate research profile but still requires manual review and paper/live policy approval; no live flags are enabled here.',
  },
  {
    symbol: 'NAS100',
    symbolCustomName: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3',
    displayName: 'NAS100 Index Opening Range Momentum V3 Pullback',
    status: 'paper_testing',
    paperEnabled: true,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_VERSION,
    logicName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
    registryLogicName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
    timeframes: INDEX_OPENING_RANGE_MOMENTUM_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    parameterSchema: nas100IndexOpeningRangeMomentumV3.getDefaultParameterSchema(),
    parameters: nas100IndexOpeningRangeMomentumV3.getDefaultParameters(),
    hypothesis: 'NAS100 V3 keeps the V2 opening-range continuation family but fixes the chase-entry problem: it must wait for closed M5 bars to confirm the breakout, pull back in a controlled way, hold the retest zone, and turn back with bounded extension before entry.',
    designNotes: 'V3 was created after reviewing NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2 Pos #67955358, where V2 entered on the breakout impulse before the expected pullback. V3 reuses the guarded NAS100 pullback-continuation engine under the V3 logic ID: closed M5 breakout hold, meaningful pullback, retest hold, bounded turn candle, EMA reclaim, and structure-anchored stop are required before entry. A 2026-07-01 MT5-spread rerun found the prior validation cache had no candle spread, causing the inherited spreadAtrMaxRatio=0.10 to over-filter real MT5 history. The selected paper-testing profile is allowedUtcHours=[0..18,20..23], spreadAtrMaxRatio=0.30, cooldownBarsAfterAnyExit=6, cooldownBarsAfterSL=24, maxTurnRelativeVolume=1, minHigherTrendSeparationAtr=0.8, minEntryExtensionAtr=0.85, maxEntryExtensionAtr=1.1. Validation on saved MT5 candles 2025-07-01..2026-06-30 with median historical spread cost 2.3 index points + 0.1 slippage: full 15 trades, net +359.4912, PF 7.1609, avgR +0.9916, maxDD 0.4299%, maxCL 2; reset 2025 7 trades, all winners; reset 2026 8 trades, PF 2.7858; 2x cost PF 3.6453; 3x cost PF 3.0069. Sample remains small and the 19 UTC exclusion is a paper-stage hypothesis, so liveEnabled/allowLive/isPrimaryLive remain false.',
  },
  {
    symbol: 'NAS100',
    symbolCustomName: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4',
    displayName: 'NAS100 Index Opening Range Momentum V4 Multi Module Pullback',
    status: 'paper_testing',
    paperEnabled: true,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_VERSION,
    logicName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
    registryLogicName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
    timeframes: INDEX_OPENING_RANGE_MOMENTUM_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    parameterSchema: nas100IndexOpeningRangeMomentumV4.getDefaultParameterSchema(),
    parameters: nas100IndexOpeningRangeMomentumV4.getDefaultParameters(),
    hypothesis: 'NAS100 V4 keeps the V3 no-chase pullback rule, then adds an established-trend secondary pullback module to lift annual trade count into a more useful paper sample while still requiring closed M5 pullback and directional-turn evidence.',
    designNotes: 'Created on 2026-07-01 after V3 validation showed strong PF but only 15 trades across 2025-07-01..2026-06-30. V4 enables enableSecondaryTrendPullback=true while preserving V3 pullback geometry, volume cap, cooldowns, 0.30 spread/ATR filter, and 0.25% risk. The selected paper-testing profile excludes UTC 19 and 20 after diagnostics showed UTC 20 contributed five losing/weak trades in the secondary module. Validation on saved MT5 candles 2025-07-01..2026-06-30 with median historical spread cost 2.3 index points + 0.1 slippage: full 32 trades, net +377.9215, PF 2.1643, win rate 53.13%, avgR +0.4892, maxDD 1.0547%, maxCL 4; by module, breakout pullback 14 trades and established-trend pullback 18 trades. Reset 2025: 14 trades, PF 2.2644, avgR +0.5392, maxCL 4. Reset 2026: 18 trades, PF 2.1047, avgR +0.4572, maxCL 2. Cost stress stayed positive: 2x cost net +233.5925, PF 1.6433, maxCL 4; 3x cost net +161.5768, PF 1.4534, maxCL 4. 2025_Q3 still had only 3 losing trades, so this remains paper_testing only; liveEnabled/allowLive/isPrimaryLive remain false until forward evidence confirms the added secondary module.',
  },
  {
    symbol: 'NAS100',
    symbolCustomName: 'NAS100_VWAP_MEAN_REVERSION_V1',
    displayName: 'NAS100 VWAP Mean Reversion V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: NAS100_VWAP_MEAN_REVERSION_V1_VERSION,
    logicName: NAS100_VWAP_MEAN_REVERSION_V1,
    registryLogicName: NAS100_VWAP_MEAN_REVERSION_V1,
    timeframes: {
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '15m',
    },
    riskConfig: {
      maxRiskPerTradePct: 0.25,
      maxDailyLossR: 1,
      maxConsecutiveLosses: 2,
    },
    parameterSchema: nas100VwapMeanReversionV1.getDefaultParameterSchema(),
    parameters: nas100VwapMeanReversionV1.getDefaultParameters(),
    hypothesis: 'NAS100 VWAP mean reversion should only participate when the market is non-trending: M5 price stretches 1.6+ ATR away from session VWAP during the cleaner Asia/MYT late-morning window, rejects the extreme with a false break or long wick, then closes a reversal candle back toward VWAP. The default target is VWAP, not a large trend-following R multiple.',
    designNotes: 'Created on 2026-07-02 from the VWAP Mean Reversion thesis: suitable for range-bound NAS100 conditions and unsuitable for strong trend days. The first broad Asia-window version traded UTC 0-8 and looked deceptively near-flat in the UI because the run used zero execution cost: 54 trades, PF 1.0829, net +5.6253, avgR -0.1223, maxCL 6. Replaying the same saved MT5 candles with median historical spread cost 2.3 index points + 0.1 slippage exposed it as unqualified: 54 trades, net -7.3347, PF 0.9038, avgR -0.2111, maxCL 6; 2025_Q3, 2025_Q4, and 2026_Q1 were negative, while 2026_Q2/June carried the recovery. Diagnostics showed hours 5 and 8 UTC were strongly negative, BUY was weaker than SELL, and lower-score entries let the strategy fade trend pauses. The revised conservative draft keeps only UTC 2,3,4, requires minSignalScore=88 and minRewardRisk=0.85, with the same VWAP target and structure stop. Full rerun on saved MT5 candles 2025-07-02..2026-07-02 with median spread/slippage: 13 trades, net +20.5385, PF 2.9385, avgR +0.5152, maxDD 4.4766, maxCL 2; 2025: 5 trades, PF 2.3680; 2026: 8 trades, PF 3.1135; quarterly PnL was positive in 2025_Q3, 2025_Q4, 2026_Q1, and 2026_Q2. This is a cleaner but very small sample, so it remains draft only; paperEnabled/liveEnabled/allowLive/isPrimaryLive remain false until more history or forward paper evidence confirms the edge.',
  },
  {
    symbol: 'NAS100',
    symbolCustomName: 'NAS100_PROBABILITY_MOMENTUM_SCALPER_V1',
    displayName: 'NAS100 Probability Momentum Scalper V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION,
    logicName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
    registryLogicName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
    timeframes: NAS100_PROBABILITY_MOMENTUM_SCALPER_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.2,
      maxDailyLossR: 1.5,
      maxConsecutiveLosses: 3,
    },
    parameterSchema: nas100ProbabilityMomentumScalperV1.getDefaultParameterSchema(),
    parameters: nas100ProbabilityMomentumScalperV1.getDefaultParameters(),
    hypothesis: 'NAS100 short-term edge should be expressed as a cost-adjusted probability that the proposed TP is hit before the proposed SL. The primary module trades M15/H1-aligned M5 EMA/VWAP trend pullbacks confirmed on M1; the secondary module only fades high-quality liquidity sweeps with stricter probability and edge thresholds.',
    designNotes: 'Created on 2026-07-09 from the NAS100 Probability Momentum Scalper report. This is the first automatable, explainable implementation of the thesis rather than a trained ML model: it computes P_buy_hit_tp_first, P_sell_hit_tp_first, and P_no_trade from interpretable features including M15/H1 trend, M5 EMA20/EMA50, session VWAP, M1 pullback/sweep confirmation, ATR regime, spread cost, session filters, and news/risk guards. Dynamic TP/SL are sized from M5 ATR with delayed breakeven only after about 65% TP progress and a 45-minute time stop. Defaults keep it draft-only with paper/live/allowLive/isPrimaryLive false; it must be backtested with real spread/slippage and then forward-tested before any promotion.',
  },
  {
    symbol: 'NAS100',
    symbolCustomName: 'NAS100_TREND_PULLBACK_CONTINUATION_V1',
    displayName: 'NAS100 Trend Pullback Continuation V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: NAS100_TREND_PULLBACK_CONTINUATION_V1_VERSION,
    logicName: NAS100_TREND_PULLBACK_CONTINUATION_V1,
    registryLogicName: NAS100_TREND_PULLBACK_CONTINUATION_V1,
    timeframes: INDEX_OPENING_RANGE_MOMENTUM_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    parameterSchema: nas100TrendPullbackContinuationV1.getDefaultParameterSchema(),
    parameters: nas100TrendPullbackContinuationV1.getDefaultParameters(),
    hypothesis: 'NAS100 edge should come from multi-timeframe trend continuation: require clear 15m/1h direction, ignore the first structure break, wait for closed bars to remain outside, enter only after a held pullback and renewed 5m strength or weakness, and anchor risk beyond the pullback structure.',
    designNotes: '2026-06-23 DST-safe New York opening-range/open-chaos audit plus a natural controlled-turn volume cap: the entry turn cannot exceed the previous 20 closed M5 candles average volume. Validation uses observed NAS100 paper spread median 2.9 points plus 0.1 point slippage, with no UTC-hour optimization. Full window: 25 trades, PF 1.8677, avgR +0.3891, maxDD 1.296%, maxCL 4; fixed 2025 IS: 16 trades, PF 2.0535; reset 2026 OOS: 9 trades, PF 1.5640, maxCL 2. Volume-cap neighbors 0.9/1.0/1.1 returned PF 2.0930/1.8677/1.4954; the disabled control returned PF 1.4029. Cost stress stayed positive at PF 1.5492/1.3498/1.1211 for 1.5x/2x/3x costs. 2025 Q2/Q3 and 2026 Q1 remained negative. Two theory-driven established-trend secondary pullback variants were rejected in fixed 2025 IS and remain disabled by default. Source audit found live NAS100 HCC files for 2017-2026 but live MaxBars=100000, while paper has 2024-2026 HCC files and MaxBars=1500000. The broader paper history is not accepted yet because scoped API ingestion and overlapping paper/live OHLC consistency remain unverified, so sample and forward-evidence gates are still unproven. This remains NEEDS_REWORK, not paper-ready or live-ready; keep paper/live/allowLive/isPrimaryLive false.',
  },
  {
    symbol: 'US30',
    symbolCustomName: 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1',
    displayName: 'US30 Opening Range Failed Breakout Fade V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1_VERSION,
    logicName: US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1,
    registryLogicName: US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1,
    timeframes: INDEX_OPENING_RANGE_MOMENTUM_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
    },
    parameterSchema: us30OpeningRangeFailedBreakoutFade.getDefaultParameterSchema(),
    parameters: {
      ...us30OpeningRangeFailedBreakoutFade.getDefaultParameters(),
      targetMode: 'opposite_boundary',
      minTargetR: 0.3,
      minSignalScore: 55,
      blockStrongHigherTrend: false,
    },
    hypothesis: 'US30 V1 opening-range continuation repeatedly failed because broad breakout chasing had direction errors and clustered losses. This V2 tests the opposite thesis: wait for the US cash-session opening range to break, require price to reclaim back inside the range on a closed bar, then fade the failed breakout toward range mid/opposite boundary with strict daily-loss and cooldown guardrails.',
    designNotes: 'Created after archiving US30_INDEX_OPENING_RANGE_MOMENTUM_V1. Default remains disabled. 2026-06-16 focused candidate 21 reproduced the best V2 thesis on 2026-01-01..2026-06-05: 131 trades, net +14.1073, PF 1.2026, avgR +0.0863, maxDD 20.1808, max consecutive losses 6, using opposite_boundary target, minSignalScore=55, minTargetR=0.3, failedBreakoutLookbackBars=12, blockStrongHigherTrend=false. This is a weak research edge only; maxDD and clustered loss risk are still too high for paper/live. Continue grid/OOS filtering before enabling.',
  },
  {
    symbol: 'US30',
    symbolCustomName: 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2',
    displayName: 'US30 Opening Range Failed Breakout Fade V2',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2_VERSION,
    logicName: US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2,
    registryLogicName: US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2,
    timeframes: INDEX_OPENING_RANGE_MOMENTUM_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
      maxDailyLossR: 1,
      maxConsecutiveLosses: 2,
    },
    parameterSchema: us30OpeningRangeFailedBreakoutFadeV2.getDefaultParameterSchema(),
    parameters: {
      ...us30OpeningRangeFailedBreakoutFadeV2.getDefaultParameters(),
      targetMode: 'opposite_boundary',
      minTargetR: 0.75,
      minSignalScore: 55,
      failedBreakoutLookbackBars: 12,
      blockStrongHigherTrend: false,
      maxRiskAtr: 3,
      maxRiskRangeMultiple: 1.1,
      maxBarsInTrade: 36,
    },
    hypothesis: 'US30 failed-breakout fade may already contain a small fade edge, but V1 is dominated by low-R trades and one extreme SL anchor. This replacement V2 keeps the V1 thesis and mechanics while requiring rewardR >= 0.75 and rejecting SL distance above 3 ATR or 1.1x the opening range.',
    designNotes: '2026-07-06 replacement V2 after archiving the first spike-guard V2 draft. The research hypothesis came from a no-code V1 counterfactual on 2025-04-01..2025-06-05: original V1 had 59 trades, net +6.7892, PF 1.0191; removing only the Apr 7 17:20 UTC -160.7952 loss lifted PF to 1.8619; filtering V1 to rewardR >= 0.75 produced 31 trades, net +122.5144, PF 2.6098, max closed DD 19.2687. This V2 therefore avoids redesigning the strategy and instead adds only rewardR >= 0.75 plus riskDistance caps of 3 ATR and 1.1x opening range. Previous complex V2 with min-lot/time-exit filters is archived in the DB, not promoted.',
  },
  {
    symbol: 'US30',
    symbolCustomName: 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3',
    displayName: 'US30 Opening Range Failed Breakout Fade V3',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3_VERSION,
    logicName: US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3,
    registryLogicName: US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3,
    timeframes: INDEX_OPENING_RANGE_MOMENTUM_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
      maxDailyLossR: 1,
      maxConsecutiveLosses: 2,
    },
    parameterSchema: us30OpeningRangeFailedBreakoutFadeV3.getDefaultParameterSchema(),
    parameters: {
      ...us30OpeningRangeFailedBreakoutFadeV3.getDefaultParameters(),
      targetMode: 'opposite_boundary',
      minTargetR: 0.3,
      minSignalScore: 55,
      failedBreakoutLookbackBars: 12,
      blockStrongHigherTrend: false,
      maxRiskAtr: 3.6,
      maxRiskRangeMultiple: 2.2,
      maxBarsInTrade: 36,
    },
    hypothesis: 'US30 V3 tests a narrower fix after V2 underperformed V1: preserve V1-style failed-breakout fades and low-R winners, but reject entries whose stop is abnormally far from the reclaim close versus ATR or the opening range.',
    designNotes: 'Created on 2026-07-07 after comparing V1 and replacement V2. V2 improved the Apr 2025 abnormal-loss window but its rewardR >= 0.75 filter removed too many profitable low-R fades in later windows. V3 therefore reverts the baseline target filter to V1 minTargetR=0.3 and only keeps a wide catastrophic-risk guard: maxRiskAtr=3.6 and maxRiskRangeMultiple=2.2. The intended rejected case is the Apr 7 2025 17:20 UTC SELL, where a stale spike anchor pushed risk distance to roughly 3.8 ATR and more than 2x the opening range before price reversed hard into SL. This remains a research draft until multi-window backtests show the guard improves drawdown without damaging the broader V1 expectancy.',
  },
  {
    symbol: 'US30',
    symbolCustomName: 'US30_M15_TREND_PULLBACK_V1',
    displayName: 'US30 M15 Trend Pullback V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: US30_M15_TREND_PULLBACK_V1_VERSION,
    logicName: US30_M15_TREND_PULLBACK_V1,
    registryLogicName: US30_M15_TREND_PULLBACK_V1,
    timeframes: INDEX_OPENING_RANGE_MOMENTUM_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    },
    parameterSchema: us30M15TrendPullbackV1.getDefaultParameterSchema(),
    parameters: us30M15TrendPullbackV1.getDefaultParameters(),
    hypothesis: 'US30 may be more stable when it avoids chasing the first impulse and instead waits for a confirmed M15 EMA20/EMA50 trend, higher-high/higher-low or lower-high/lower-low structure, and an M5 pullback into EMA20/EMA50 with shrinking countertrend candles plus an engulfing, pin-bar, or previous-bar break confirmation.',
    designNotes: 'Created from Model 3: M15 trend pullback. Defaults keep it as a disabled draft: M15 is the setup timeframe, M5 is the entry timeframe, stop is anchored beyond the pullback extreme with a minimum 1 ATR distance, final target is 2R, optional first partial is the prior swing high/low, and strong-trend trailing is tagged to M15 EMA20 through the signal exit plan. Guardrails cap trading at two trades per day and two consecutive losses; after a first false-breakout loss, a second trade must wait for fresh M15 trend reconfirmation. Requires MT5-spread backtest and paper observation before promotion.',
  },
  {
    symbol: 'US30',
    symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
    displayName: 'US30 Probability Range Scalper V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version: US30_PROBABILITY_RANGE_SCALPER_V1_VERSION,
    logicName: US30_PROBABILITY_RANGE_SCALPER_V1,
    registryLogicName: US30_PROBABILITY_RANGE_SCALPER_V1,
    timeframes: US30_PROBABILITY_RANGE_SCALPER_TIMEFRAMES,
    riskConfig: {
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
      allowAggressiveMinLot: true,
      sourceCandleTimeZone: 'Europe/Athens',
    },
    parameterSchema: us30ProbabilityRangeScalperV1.getDefaultParameterSchema(),
    parameters: {
      ...us30ProbabilityRangeScalperV1.getDefaultParameters(),
      setupTimeframe: '5m',
      entryTimeframe: '5m',
      higherTimeframe: '15m',
      enabled: false,
      rangeStartUtcHour: 13,
      rangeStartUtcMinute: 30,
      openingRangeMinutes: 15,
      entryMode: 'target_bucket_rules',
      entrySessionRangesUtc: [[13, 21]],
      targetBucketRules: Us30ProbabilityRangeScalperV1.DEFAULT_TARGET_BUCKET_RULES,
      targetRewardRisk: 1.25,
      targetSlAtrMultiplier: 1.2,
      minSlPoints: 35,
      maxSlPoints: 100,
      minContinuationProbability: 0.61,
      minReversalProbability: 0.63,
      minProbabilityEdge: 0.08,
      tpAtrMultiplier: 0.55,
      slAtrMultiplier: 0.6,
      maxMinutesInTrade: 60,
      signalBreakevenEnabled: false,
      signalTrailingEnabled: false,
      enableProbabilityReversalExit: false,
      cooldownBarsAfterAnyExit: 1,
      cooldownBarsAfterSL: 0,
      maxDailyTrades: 20,
      maxDailyLosses: 0,
      maxConsecutiveLosses: 0,
      blockNewsWindow: false,
    },
    hypothesis: 'US30 probability range scalper should trade less often and only when opening-range, VWAP, and sweep/failure structure create a clear probability edge that one side will hit TP before SL. The first version implements a rule-based probability proxy for P_buy_hit_tp_first and P_sell_hit_tp_first rather than a trained model.',
    designNotes: '2026-07-09 optimization changed the default backtest profile from broad probability scoring to target_bucket_rules. The target profile keeps the original probability_models path available, but the default entry gate now trades only historically favorable US30 M5 states defined by source-candle day/hour, side, ATR/long-ATR regime, session VWAP distance, and 6-bar momentum. Exits are fixed 1.25R with SL = clamp(1.2 * ATR14, 35, 100), a 60-minute time stop, and signal-level BE/trailing/probability-reversal exits disabled. The 2026-08-02 execution contract adds one completed M5 bar after every exit, Live-Parity daily-stop replay, Europe/Athens broker-source clock normalization for execution-day grouping, strict protective geometry, and exact-volume MT5 risk receipts. The 360 target rules themselves remain unchanged.',
  },
  {
    symbol: 'GBPJPY',
    symbolCustomName: 'GBPJPY_VOLATILITY_BREAKOUT_V1',
    displayName: 'GBPJPY Volatility Breakout V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    logicName: PLACEHOLDER_SYMBOL_CUSTOM,
    timeframes: DEFAULT_TIMEFRAMES,
    parameterSchema: GENERIC_SYMBOL_CUSTOM_PARAMETER_SCHEMA,
    parameters: {},
    hypothesis: 'GBPJPY is high volatility JPY cross; potential edge may come from London session volatility expansion and risk-on/risk-off flows.',
  },
  {
    symbol: 'AUDUSD',
    symbolCustomName: 'AUDUSD_SESSION_PULLBACK_V1',
    displayName: 'AUDUSD Session Pullback V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    logicName: PLACEHOLDER_SYMBOL_CUSTOM,
    timeframes: DEFAULT_TIMEFRAMES,
    parameterSchema: GENERIC_SYMBOL_CUSTOM_PARAMETER_SCHEMA,
    parameters: {},
    hypothesis: 'AUDUSD may require commodity currency / Asia session / risk sentiment specific pullback logic instead of generic momentum.',
  },
]);

function cloneValue(value) {
  return JSON.parse(JSON.stringify(value));
}

function getDefaultSymbolCustomDrafts() {
  return cloneValue(DEFAULT_SYMBOL_CUSTOM_DRAFTS);
}

module.exports = {
  GENERIC_SYMBOL_CUSTOM_PARAMETER_SCHEMA,
  DEFAULT_SYMBOL_CUSTOM_DRAFTS,
  getDefaultSymbolCustomDrafts,
};
