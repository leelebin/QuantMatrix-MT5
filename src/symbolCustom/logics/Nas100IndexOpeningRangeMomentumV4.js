const Nas100TrendPullbackContinuationV1 = require('./Nas100TrendPullbackContinuationV1');

const NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4 = 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4';
const NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_VERSION = 4;
const CANDIDATE_PRESET = 'nas100_m15_m5_index_opening_range_momentum_v4_multi_module_pullback';

const MULTI_MODULE_PULLBACK_DEFAULTS = Object.freeze({
  enabled: true,
  allowedUtcHours: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23],
  confirmOutsideBars: 2,
  minPullbackDepthAtr: 0.25,
  maxPullbackDepthAtr: 1.6,
  maxRetestOvershootAtr: 0.2,
  minTurnBodyAtr: 0.12,
  maxTurnBodyAtr: 0.9,
  minEntryExtensionAtr: 0.85,
  maxEntryExtensionAtr: 1.1,
  minHigherTrendSeparationAtr: 0.8,
  useTurnVolumeCap: true,
  maxTurnRelativeVolume: 1,
  enableSecondaryTrendPullback: true,
  cooldownBarsAfterAnyExit: 6,
  cooldownBarsAfterSL: 24,
  maxDailyTrades: 2,
  maxDailyLosses: 2,
  maxConsecutiveLosses: 2,
  blockNewsWindow: false,
  spreadAtrMaxRatio: 0.3,
});

function cloneValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function withDefaultOverrides(schema = [], defaults = {}) {
  return schema.map((field) => {
    if (!Object.prototype.hasOwnProperty.call(defaults, field.key)) return field;
    return {
      ...field,
      defaultValue: cloneValue(defaults[field.key]),
    };
  });
}

function rewriteResultForV4(result = {}, logic) {
  const rewritten = cloneValue(result) || {};
  const side = String(rewritten.signal || '').toUpperCase();
  const isEntrySignal = side === 'BUY' || side === 'SELL';
  const entryModule = rewritten.metadata?.entryModule || 'BREAKOUT_PULLBACK';
  const isSecondary = entryModule === 'ESTABLISHED_TREND_PULLBACK';
  const metadata = {
    ...(rewritten.metadata || {}),
    source: 'symbolCustom',
    symbolCustomName: logic.name,
    logicName: logic.name,
    strategyName: logic.description,
    candidatePreset: logic.candidatePreset,
    setupType: logic.setupType,
    module: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_MULTI_MODULE',
    parentLogic: 'NAS100_TREND_PULLBACK_CONTINUATION_V1',
    entryModel: 'BREAKOUT_OR_ESTABLISHED_TREND_PULLBACK',
    requiresPullbackBeforeEntry: true,
    v4Objective: 'Increase annual sample size by adding established-trend pullbacks while preserving the V3 closed-bar pullback guardrails.',
  };

  rewritten.symbolCustomName = logic.name;
  rewritten.logicName = logic.name;
  rewritten.metadata = metadata;

  if (isEntrySignal) {
    const moduleReason = isSecondary
      ? 'SECONDARY_PULLBACK'
      : 'BREAKOUT_PULLBACK';
    rewritten.moduleName = isSecondary
      ? 'ESTABLISHED_TREND_PULLBACK'
      : 'BREAKOUT_PULLBACK';
    rewritten.reasonCode = `NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_${moduleReason}_${side}`;
    rewritten.reason = isSecondary
      ? `${side} NAS100 opening-range momentum V4 after established-trend secondary pullback and directional turn`
      : `${side} NAS100 opening-range momentum V4 after breakout pullback and directional turn`;
    rewritten.metadata.pattern = isSecondary
      ? (side === 'BUY' ? 'NAS100_V4_BULL_ESTABLISHED_TREND_PULLBACK' : 'NAS100_V4_BEAR_ESTABLISHED_TREND_REBOUND')
      : (side === 'BUY' ? 'NAS100_V4_BULL_BREAKOUT_PULLBACK_RECLAIM' : 'NAS100_V4_BEAR_BREAKDOWN_PULLBACK_REJECT');
  }

  if (rewritten.effectiveExitPlan) {
    rewritten.exitPlan = cloneValue(rewritten.effectiveExitPlan);
  }

  return rewritten;
}

class Nas100IndexOpeningRangeMomentumV4 extends Nas100TrendPullbackContinuationV1 {
  constructor() {
    super();
    this.name = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4;
    this.symbol = 'NAS100';
    this.description = 'NAS100 opening-range momentum V4. Extends the V3 pullback fix with an established-trend secondary pullback module to improve annual sample size without returning to chase entries.';
    this.candidatePreset = CANDIDATE_PRESET;
    this.setupType = 'nas100_index_opening_range_momentum_v4_multi_module_pullback';
    this.defaultParameters = {
      ...super.getDefaultParameters(),
      ...cloneValue(MULTI_MODULE_PULLBACK_DEFAULTS),
      logicId: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
      symbol: 'NAS100',
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
    };
    this.parameterSchema = withDefaultOverrides(super.getDefaultParameterSchema(), this.defaultParameters);
    this.allowLiveAnalysis = true;
    this.liveBlockedReason = `${NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4} requires paper validation and explicit live flags before execution`;
  }

  getDefaultParameterSchema() {
    return cloneValue(this.parameterSchema);
  }

  getDefaultParameters() {
    return cloneValue(this.defaultParameters);
  }

  analyze(context = {}) {
    const parameters = {
      ...this.getDefaultParameters(),
      ...(context.parameters || {}),
    };
    return rewriteResultForV4(super.analyze({
      ...context,
      symbolCustomName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
      logicName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
      parameters,
    }), this);
  }
}

Nas100IndexOpeningRangeMomentumV4.NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4 = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4;
Nas100IndexOpeningRangeMomentumV4.NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_VERSION = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_VERSION;
Nas100IndexOpeningRangeMomentumV4.CANDIDATE_PRESET = CANDIDATE_PRESET;
Nas100IndexOpeningRangeMomentumV4.MULTI_MODULE_PULLBACK_DEFAULTS = MULTI_MODULE_PULLBACK_DEFAULTS;

module.exports = Nas100IndexOpeningRangeMomentumV4;
module.exports.NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4 = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4;
module.exports.NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_VERSION = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_VERSION;
module.exports.MULTI_MODULE_PULLBACK_DEFAULTS = MULTI_MODULE_PULLBACK_DEFAULTS;
