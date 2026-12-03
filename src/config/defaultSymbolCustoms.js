const XauusdM15SqueezeExpansionV1 = require('../symbolCustom/logics/XauusdM15SqueezeExpansionV1');
const XagusdVolTargetTrendV1 = require('../symbolCustom/logics/XagusdVolTargetTrendV1');
const Nas100IndexOpeningRangeMomentumV4 = require('../symbolCustom/logics/Nas100IndexOpeningRangeMomentumV4');
const Us30ProbabilityRangeScalperV1 = require('../symbolCustom/logics/Us30ProbabilityRangeScalperV1');

const {
  XAUUSD_M15_SQUEEZE_EXPANSION_V1,
  XAUUSD_M15_SQUEEZE_EXPANSION_V1_VERSION,
} = XauusdM15SqueezeExpansionV1;
const {
  XAGUSD_VOL_TARGET_TREND_V1,
  XAGUSD_VOL_TARGET_TREND_V1_VERSION,
} = XagusdVolTargetTrendV1;
const {
  NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
  NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_VERSION,
} = Nas100IndexOpeningRangeMomentumV4;
const {
  US30_PROBABILITY_RANGE_SCALPER_V1,
  US30_PROBABILITY_RANGE_SCALPER_V1_VERSION,
} = Us30ProbabilityRangeScalperV1;
const xauusdM15SqueezeExpansion = new XauusdM15SqueezeExpansionV1();
const xagusdVolTargetTrend = new XagusdVolTargetTrendV1();
const nas100IndexOpeningRangeMomentumV4 = new Nas100IndexOpeningRangeMomentumV4();
const us30ProbabilityRangeScalperV1 = new Us30ProbabilityRangeScalperV1();
const MetalsSqueezeBreakoutV1 = require('../symbolCustom/logics/MetalsSqueezeBreakoutV1');
const IndexRsi2PullbackV1 = require('../symbolCustom/logics/IndexRsi2PullbackV1');
const { METALS_SQUEEZE_BREAKOUT_V1, METALS_SQUEEZE_BREAKOUT_V1_VERSION } = MetalsSqueezeBreakoutV1;
const { INDEX_RSI2_PULLBACK_V1, INDEX_RSI2_PULLBACK_V1_VERSION } = IndexRsi2PullbackV1;
const metalsSqueezeBreakoutV1 = new MetalsSqueezeBreakoutV1();
const indexRsi2PullbackV1 = new IndexRsi2PullbackV1();
const METALS_SQUEEZE_BREAKOUT_TIMEFRAMES = Object.freeze({ setupTimeframe: '1h', entryTimeframe: '1h', higherTimeframe: '1h' });
const INDEX_RSI2_PULLBACK_TIMEFRAMES = Object.freeze({ setupTimeframe: '1d', entryTimeframe: '1d', higherTimeframe: '1d' });
const RESEARCH_20261130_NOTES = 'Research 2026-11-30 (thread: strategy R&D plan; files strategy-rnd-20261130). Elev8 data 2023-06..2026-11, stress cost, fixed 0.5% risk. Portfolio B+D dev/val 2023-06..2026-05: ~16%/yr, maxDD 4.6%; frozen-rule holdout 2026-06..11: 76 trades PF 1.30, +3.8% in 6 months. Paper only until forward evidence.';

function buildResearch20261130Draft(symbol, logicName, version, timeframes, logic, hypothesis) {
  return {
    symbol,
    symbolCustomName: `${symbol}_${logicName}`,
    displayName: `${symbol} ${logicName}`,
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    isPrimaryLive: false,
    allowLive: false,
    version,
    logicName,
    registryLogicName: logicName,
    timeframes,
    riskConfig: { maxRiskPerTradePct: 0.5 },
    parameterSchema: logic.getDefaultParameterSchema(),
    parameters: logic.getDefaultParameters(),
    hypothesis,
    designNotes: RESEARCH_20261130_NOTES,
  };
}

const Rsi2ReversionBothV1 = require('../symbolCustom/logics/Rsi2ReversionBothV1');
const IndexOpenDriveV1 = require('../symbolCustom/logics/IndexOpenDriveV1');
const MondayGapFadeV1 = require('../symbolCustom/logics/MondayGapFadeV1');
const SqueezeBreakoutD1V1 = require('../symbolCustom/logics/SqueezeBreakoutD1V1');
const { RSI2_REVERSION_BOTH_V1, RSI2_REVERSION_BOTH_V1_VERSION } = Rsi2ReversionBothV1;
const { INDEX_OPEN_DRIVE_V1, INDEX_OPEN_DRIVE_V1_VERSION } = IndexOpenDriveV1;
const { MONDAY_GAP_FADE_V1, MONDAY_GAP_FADE_V1_VERSION } = MondayGapFadeV1;
const { SQUEEZE_BREAKOUT_D1_V1, SQUEEZE_BREAKOUT_D1_V1_VERSION } = SqueezeBreakoutD1V1;
const rsi2ReversionBothV1 = new Rsi2ReversionBothV1();
const indexOpenDriveV1 = new IndexOpenDriveV1();
const mondayGapFadeV1 = new MondayGapFadeV1();
const squeezeBreakoutD1V1 = new SqueezeBreakoutD1V1();
const D1_TIMEFRAMES = Object.freeze({ setupTimeframe: '1d', entryTimeframe: '1d', higherTimeframe: '1d' });
const OPEN_DRIVE_TIMEFRAMES = Object.freeze({ setupTimeframe: '5m', entryTimeframe: '5m', higherTimeframe: '1d' });
const GAP_FADE_TIMEFRAMES = Object.freeze({ setupTimeframe: '1h', entryTimeframe: '5m', higherTimeframe: '1h' });
const RESEARCH_20261201_NOTES = 'EXPERIMENT (research round 3, 2026-12-01, strategy-rnd-20261130/screen-round3.md): near-miss, did NOT pass the cross-symbol gate. Draft for backtest tuning only; off by default. Locked holdout rule: judge changes on 2023-06..2026-05 only, then forward paper.';
function buildResearch20261201Draft(symbol, logicName, version, timeframes, logic, hypothesis) {
  return { ...buildResearch20261130Draft(symbol, logicName, version, timeframes, logic, hypothesis), designNotes: RESEARCH_20261201_NOTES };
}
const RSI2_BOTH_HYPOTHESIS = 'Daily RSI(2) extreme against the SMA200 trend reverts: buy RSI<20 above SMA200, sell RSI>80 below SMA200, exit on close across SMA5, SL 2 ATR20. Stress cost: 4-5 of 10 symbols positive in dev and val, PF 1.1-1.4.';
const OPEN_DRIVE_HYPOTHESIS = 'The direction of the first 15 minutes after the NY cash open tends to continue into the close on NAS100. SL 0.2 x D1 ATR14, exit 15:55 NY. Stress cost dev +60R PF 1.15, val +1.7R; US30/SPX500 negative.';
const GAP_FADE_HYPOTHESIS = 'Large Monday weekend gaps (> 0.6 H1 ATR) on indices tend to fill on Monday. Fade at the first M5 close, target Friday close, SL 1.5 ATR, exit end of Monday. Unstable: dev -16R, val +33R.';
const SQUEEZE_D1_HYPOTHESIS = 'Daily version of the B squeeze: BB(20,2) inside KC(20,1.5) for 8+ days then a close outside the band with EMA200 -> trend expansion; chandelier 3.5 ATR, 40-day time exit. Few trades; clearly positive only on JPN225 (GER40 weaker).';

const METALS_SQUEEZE_HYPOTHESIS = 'H1 Bollinger(20,2) inside Keltner(20,1.5 ATR) for 12+ bars, then a close outside the band in the EMA200 direction starts a volatility expansion. SL 1.5 ATR20, chandelier trail 3.5 ATR from best close, 200-bar time exit. Same parameters on XAUUSD and XAGUSD.';
const INDEX_RSI2_HYPOTHESIS = 'Daily long-only: close above SMA200 and RSI(2) below 20 marks a short-term oversold dip inside an uptrend; exit on the first close above SMA10, SL 2 ATR20, 21-day time exit. One parameter set validated on US30, NAS100, SPX500, GER40 and JPN225.';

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










const XAUUSD_RESEARCH_M15_M5_TIMEFRAMES = Object.freeze({
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
});





const XAGUSD_VOL_TARGET_TREND_TIMEFRAMES = Object.freeze({
  setupTimeframe: '1h',
  entryTimeframe: '1h',
  higherTimeframe: '4h',
});


const INDEX_OPENING_RANGE_MOMENTUM_TIMEFRAMES = Object.freeze({
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '1h',
});


const US30_PROBABILITY_RANGE_SCALPER_TIMEFRAMES = Object.freeze({
  setupTimeframe: '5m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
});

const DEFAULT_SYMBOL_CUSTOM_DRAFTS = Object.freeze([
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
  buildResearch20261130Draft('XAUUSD', METALS_SQUEEZE_BREAKOUT_V1, METALS_SQUEEZE_BREAKOUT_V1_VERSION, METALS_SQUEEZE_BREAKOUT_TIMEFRAMES, metalsSqueezeBreakoutV1, METALS_SQUEEZE_HYPOTHESIS),
  buildResearch20261130Draft('XAGUSD', METALS_SQUEEZE_BREAKOUT_V1, METALS_SQUEEZE_BREAKOUT_V1_VERSION, METALS_SQUEEZE_BREAKOUT_TIMEFRAMES, metalsSqueezeBreakoutV1, METALS_SQUEEZE_HYPOTHESIS),
  buildResearch20261130Draft('US30', INDEX_RSI2_PULLBACK_V1, INDEX_RSI2_PULLBACK_V1_VERSION, INDEX_RSI2_PULLBACK_TIMEFRAMES, indexRsi2PullbackV1, INDEX_RSI2_HYPOTHESIS),
  buildResearch20261130Draft('NAS100', INDEX_RSI2_PULLBACK_V1, INDEX_RSI2_PULLBACK_V1_VERSION, INDEX_RSI2_PULLBACK_TIMEFRAMES, indexRsi2PullbackV1, INDEX_RSI2_HYPOTHESIS),
  buildResearch20261130Draft('SPX500', INDEX_RSI2_PULLBACK_V1, INDEX_RSI2_PULLBACK_V1_VERSION, INDEX_RSI2_PULLBACK_TIMEFRAMES, indexRsi2PullbackV1, INDEX_RSI2_HYPOTHESIS),
  buildResearch20261201Draft('US30', RSI2_REVERSION_BOTH_V1, RSI2_REVERSION_BOTH_V1_VERSION, D1_TIMEFRAMES, rsi2ReversionBothV1, RSI2_BOTH_HYPOTHESIS),
  buildResearch20261201Draft('NAS100', RSI2_REVERSION_BOTH_V1, RSI2_REVERSION_BOTH_V1_VERSION, D1_TIMEFRAMES, rsi2ReversionBothV1, RSI2_BOTH_HYPOTHESIS),
  buildResearch20261201Draft('SPX500', RSI2_REVERSION_BOTH_V1, RSI2_REVERSION_BOTH_V1_VERSION, D1_TIMEFRAMES, rsi2ReversionBothV1, RSI2_BOTH_HYPOTHESIS),
  buildResearch20261201Draft('XAUUSD', RSI2_REVERSION_BOTH_V1, RSI2_REVERSION_BOTH_V1_VERSION, D1_TIMEFRAMES, rsi2ReversionBothV1, RSI2_BOTH_HYPOTHESIS),
  buildResearch20261201Draft('XAGUSD', RSI2_REVERSION_BOTH_V1, RSI2_REVERSION_BOTH_V1_VERSION, D1_TIMEFRAMES, rsi2ReversionBothV1, RSI2_BOTH_HYPOTHESIS),
  buildResearch20261201Draft('NAS100', INDEX_OPEN_DRIVE_V1, INDEX_OPEN_DRIVE_V1_VERSION, OPEN_DRIVE_TIMEFRAMES, indexOpenDriveV1, OPEN_DRIVE_HYPOTHESIS),
  buildResearch20261201Draft('US30', MONDAY_GAP_FADE_V1, MONDAY_GAP_FADE_V1_VERSION, GAP_FADE_TIMEFRAMES, mondayGapFadeV1, GAP_FADE_HYPOTHESIS),
  buildResearch20261201Draft('NAS100', MONDAY_GAP_FADE_V1, MONDAY_GAP_FADE_V1_VERSION, GAP_FADE_TIMEFRAMES, mondayGapFadeV1, GAP_FADE_HYPOTHESIS),
  buildResearch20261201Draft('SPX500', MONDAY_GAP_FADE_V1, MONDAY_GAP_FADE_V1_VERSION, GAP_FADE_TIMEFRAMES, mondayGapFadeV1, GAP_FADE_HYPOTHESIS),
  buildResearch20261201Draft('US30', SQUEEZE_BREAKOUT_D1_V1, SQUEEZE_BREAKOUT_D1_V1_VERSION, D1_TIMEFRAMES, squeezeBreakoutD1V1, SQUEEZE_D1_HYPOTHESIS),
  buildResearch20261201Draft('NAS100', SQUEEZE_BREAKOUT_D1_V1, SQUEEZE_BREAKOUT_D1_V1_VERSION, D1_TIMEFRAMES, squeezeBreakoutD1V1, SQUEEZE_D1_HYPOTHESIS),
  buildResearch20261201Draft('SPX500', SQUEEZE_BREAKOUT_D1_V1, SQUEEZE_BREAKOUT_D1_V1_VERSION, D1_TIMEFRAMES, squeezeBreakoutD1V1, SQUEEZE_D1_HYPOTHESIS),
  buildResearch20261201Draft('XAUUSD', SQUEEZE_BREAKOUT_D1_V1, SQUEEZE_BREAKOUT_D1_V1_VERSION, D1_TIMEFRAMES, squeezeBreakoutD1V1, SQUEEZE_D1_HYPOTHESIS),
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
