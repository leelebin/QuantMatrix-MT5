const PlaceholderSymbolCustom = require('./logics/PlaceholderSymbolCustom');
const XauusdM15SqueezeExpansionV1 = require('./logics/XauusdM15SqueezeExpansionV1');
const XagusdVolTargetTrendV1 = require('./logics/XagusdVolTargetTrendV1');
const Nas100IndexOpeningRangeMomentumV4 = require('./logics/Nas100IndexOpeningRangeMomentumV4');
const Us30ProbabilityRangeScalperV1 = require('./logics/Us30ProbabilityRangeScalperV1');
const MetalsSqueezeBreakoutV1 = require('./logics/MetalsSqueezeBreakoutV1');
const IndexRsi2PullbackV1 = require('./logics/IndexRsi2PullbackV1');
const Rsi2ReversionBothV1 = require('./logics/Rsi2ReversionBothV1');
const IndexOpenDriveV1 = require('./logics/IndexOpenDriveV1');
const MondayGapFadeV1 = require('./logics/MondayGapFadeV1');
const SqueezeBreakoutD1V1 = require('./logics/SqueezeBreakoutD1V1');

const { PLACEHOLDER_SYMBOL_CUSTOM } = PlaceholderSymbolCustom;
const { XAUUSD_M15_SQUEEZE_EXPANSION_V1 } = XauusdM15SqueezeExpansionV1;
const { XAGUSD_VOL_TARGET_TREND_V1 } = XagusdVolTargetTrendV1;
const { NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4 } = Nas100IndexOpeningRangeMomentumV4;
const { US30_PROBABILITY_RANGE_SCALPER_V1 } = Us30ProbabilityRangeScalperV1;
const { METALS_SQUEEZE_BREAKOUT_V1 } = MetalsSqueezeBreakoutV1;
const { INDEX_RSI2_PULLBACK_V1 } = IndexRsi2PullbackV1;
const { RSI2_REVERSION_BOTH_V1 } = Rsi2ReversionBothV1;
const { INDEX_OPEN_DRIVE_V1 } = IndexOpenDriveV1;
const { MONDAY_GAP_FADE_V1 } = MondayGapFadeV1;
const { SQUEEZE_BREAKOUT_D1_V1 } = SqueezeBreakoutD1V1;

const SYMBOL_CUSTOM_REGISTRY = Object.freeze({
  [PLACEHOLDER_SYMBOL_CUSTOM]: PlaceholderSymbolCustom,
  [XAUUSD_M15_SQUEEZE_EXPANSION_V1]: XauusdM15SqueezeExpansionV1,
  [XAGUSD_VOL_TARGET_TREND_V1]: XagusdVolTargetTrendV1,
  [NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4]: Nas100IndexOpeningRangeMomentumV4,
  [US30_PROBABILITY_RANGE_SCALPER_V1]: Us30ProbabilityRangeScalperV1,
  [METALS_SQUEEZE_BREAKOUT_V1]: MetalsSqueezeBreakoutV1,
  [INDEX_RSI2_PULLBACK_V1]: IndexRsi2PullbackV1,
  [RSI2_REVERSION_BOTH_V1]: Rsi2ReversionBothV1,
  [INDEX_OPEN_DRIVE_V1]: IndexOpenDriveV1,
  [MONDAY_GAP_FADE_V1]: MondayGapFadeV1,
  [SQUEEZE_BREAKOUT_D1_V1]: SqueezeBreakoutD1V1,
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
