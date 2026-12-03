const Nas100TrendPullbackContinuationV1 = require('./Nas100TrendPullbackContinuationV1');

const NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3 = 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3';
const NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_VERSION = 3;
const CANDIDATE_PRESET = 'nas100_m15_m5_index_opening_range_momentum_v3_pullback_rework';

const PULLBACK_REWORK_DEFAULTS = Object.freeze({
  enabled: true,
  allowedUtcHours: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 21, 22, 23],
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
  enableSecondaryTrendPullback: false,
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

function rewriteResultForV3(result = {}, logic) {
  const rewritten = cloneValue(result) || {};
  const side = String(rewritten.signal || '').toUpperCase();
  const isEntrySignal = side === 'BUY' || side === 'SELL';
  const metadata = {
    ...(rewritten.metadata || {}),
    source: 'symbolCustom',
    symbolCustomName: logic.name,
    logicName: logic.name,
    strategyName: logic.description,
    candidatePreset: logic.candidatePreset,
    setupType: logic.setupType,
    module: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_PULLBACK',
    parentLogic: 'NAS100_TREND_PULLBACK_CONTINUATION_V1',
    entryModel: 'CONFIRMED_BREAKOUT_PULLBACK_RECLAIM',
    requiresPullbackBeforeEntry: true,
    v2IssueMitigation: 'V3 waits for a closed M5 breakout hold, a meaningful pullback, and a directional turn before entry.',
  };

  rewritten.symbolCustomName = logic.name;
  rewritten.logicName = logic.name;
  rewritten.metadata = metadata;

  if (isEntrySignal) {
    rewritten.reasonCode = `NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_PULLBACK_${side}`;
    rewritten.reason = `${side} NAS100 opening-range momentum V3 after confirmed M5 pullback and directional turn`;
    rewritten.metadata.pattern = side === 'BUY'
      ? 'NAS100_V3_BULL_BREAKOUT_PULLBACK_RECLAIM'
      : 'NAS100_V3_BEAR_BREAKDOWN_PULLBACK_REJECT';
  }

  if (rewritten.effectiveExitPlan) {
    rewritten.exitPlan = cloneValue(rewritten.effectiveExitPlan);
  }

  return rewritten;
}

class Nas100IndexOpeningRangeMomentumV3 extends Nas100TrendPullbackContinuationV1 {
  constructor() {
    super();
    this.name = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3;
    this.symbol = 'NAS100';
    this.description = 'NAS100 opening-range momentum V3. Keeps the V2 index-continuation thesis but enters only after a closed M5 breakout hold, controlled pullback, and directional turn.';
    this.candidatePreset = CANDIDATE_PRESET;
    this.setupType = 'nas100_index_opening_range_momentum_v3_pullback';
    this.defaultParameters = {
      ...super.getDefaultParameters(),
      ...cloneValue(PULLBACK_REWORK_DEFAULTS),
      logicId: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
      symbol: 'NAS100',
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
    };
    this.parameterSchema = withDefaultOverrides(super.getDefaultParameterSchema(), this.defaultParameters);
    this.allowLiveAnalysis = true;
    this.liveBlockedReason = `${NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3} requires paper validation and explicit live flags before execution`;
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
    return rewriteResultForV3(super.analyze({
      ...context,
      symbolCustomName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
      logicName: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
      parameters,
    }), this);
  }
}

Nas100IndexOpeningRangeMomentumV3.NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3 = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3;
Nas100IndexOpeningRangeMomentumV3.NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_VERSION = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_VERSION;
Nas100IndexOpeningRangeMomentumV3.CANDIDATE_PRESET = CANDIDATE_PRESET;
Nas100IndexOpeningRangeMomentumV3.PULLBACK_REWORK_DEFAULTS = PULLBACK_REWORK_DEFAULTS;

module.exports = Nas100IndexOpeningRangeMomentumV3;
module.exports.NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3 = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3;
module.exports.NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_VERSION = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_VERSION;
module.exports.PULLBACK_REWORK_DEFAULTS = PULLBACK_REWORK_DEFAULTS;
