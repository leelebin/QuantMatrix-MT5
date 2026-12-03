const PlaceholderSymbolCustom = require('./logics/PlaceholderSymbolCustom');
const XauusdM15SqueezeExpansionV1 = require('./logics/XauusdM15SqueezeExpansionV1');
const XagusdVolTargetTrendV1 = require('./logics/XagusdVolTargetTrendV1');
const Nas100IndexOpeningRangeMomentumV4 = require('./logics/Nas100IndexOpeningRangeMomentumV4');
const Us30ProbabilityRangeScalperV1 = require('./logics/Us30ProbabilityRangeScalperV1');

const { PLACEHOLDER_SYMBOL_CUSTOM } = PlaceholderSymbolCustom;
const { XAUUSD_M15_SQUEEZE_EXPANSION_V1 } = XauusdM15SqueezeExpansionV1;
const { XAGUSD_VOL_TARGET_TREND_V1 } = XagusdVolTargetTrendV1;
const { NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4 } = Nas100IndexOpeningRangeMomentumV4;
const { US30_PROBABILITY_RANGE_SCALPER_V1 } = Us30ProbabilityRangeScalperV1;

const SYMBOL_CUSTOM_REGISTRY = Object.freeze({
  [PLACEHOLDER_SYMBOL_CUSTOM]: PlaceholderSymbolCustom,
  [XAUUSD_M15_SQUEEZE_EXPANSION_V1]: XauusdM15SqueezeExpansionV1,
  [XAGUSD_VOL_TARGET_TREND_V1]: XagusdVolTargetTrendV1,
  [NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4]: Nas100IndexOpeningRangeMomentumV4,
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
