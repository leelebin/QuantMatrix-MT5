const Us30OpeningRangeFailedBreakoutFadeV2 = require('./Us30OpeningRangeFailedBreakoutFadeV2');

const US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3 = 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3';
const US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3_VERSION = 3;
const CANDIDATE_PRESET = 'us30_opening_range_failed_breakout_fade_v3';

const V3_DEFAULT_OVERRIDES = Object.freeze({
  logicId: US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3,
  targetMode: 'opposite_boundary',
  minTargetR: 0.3,
  minSignalScore: 55,
  failedBreakoutLookbackBars: 12,
  blockStrongHigherTrend: false,
  maxRiskAtr: 3.6,
  maxRiskRangeMultiple: 2.2,
  maxBarsInTrade: 36,
});

function cloneValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function buildDefaultParameters(schema = []) {
  return schema.reduce((params, field) => {
    params[field.key] = cloneValue(field.defaultValue);
    return params;
  }, {});
}

function rewriteSchemaForV3(schema = []) {
  return Object.freeze(schema.map((field) => {
    if (!Object.prototype.hasOwnProperty.call(V3_DEFAULT_OVERRIDES, field.key)) {
      return cloneValue(field);
    }
    return {
      ...cloneValue(field),
      defaultValue: cloneValue(V3_DEFAULT_OVERRIDES[field.key]),
    };
  }));
}

function rewriteResultForV3(result = {}) {
  const rewritten = cloneValue(result) || {};
  rewritten.symbolCustomName = US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3;
  if (typeof rewritten.reason === 'string') {
    rewritten.reason = rewritten.reason.replace(/US30 V2/g, 'US30 V3');
  }
  if (rewritten.parameters) {
    rewritten.parameters.logicId = US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3;
  }
  if (rewritten.metadata) {
    rewritten.metadata.symbolCustomName = US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3;
    rewritten.metadata.logicName = US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3;
    rewritten.metadata.candidatePreset = CANDIDATE_PRESET;
    if (rewritten.metadata.parameters) {
      rewritten.metadata.parameters.logicId = US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3;
    }
    if (rewritten.metadata.debug?.maxRiskAtr != null) {
      rewritten.metadata.debug.maxRiskAtr = V3_DEFAULT_OVERRIDES.maxRiskAtr;
    }
    if (rewritten.metadata.debug?.maxRiskRangeMultiple != null) {
      rewritten.metadata.debug.maxRiskRangeMultiple = V3_DEFAULT_OVERRIDES.maxRiskRangeMultiple;
    }
  }
  return rewritten;
}

class Us30OpeningRangeFailedBreakoutFadeV3 extends Us30OpeningRangeFailedBreakoutFadeV2 {
  constructor() {
    super();
    this.name = US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3;
    this.description = 'US30 opening-range failed-breakout fade V3. It keeps V1-style low-R fades but blocks extreme SL-distance outliers.';
    this.parameterSchema = rewriteSchemaForV3(super.getDefaultParameterSchema());
    this.defaultParameters = buildDefaultParameters(this.parameterSchema);
    this.liveBlockedReason = `${US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3} live execution is blocked until out-of-sample validation passes`;
  }

  analyze(context = {}) {
    const parameters = {
      ...(context.parameters || {}),
      logicId: US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3,
    };
    return rewriteResultForV3(super.analyze({ ...context, parameters }));
  }
}

Us30OpeningRangeFailedBreakoutFadeV3.US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3 = US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3;
Us30OpeningRangeFailedBreakoutFadeV3.US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3_VERSION = US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3_VERSION;
Us30OpeningRangeFailedBreakoutFadeV3.CANDIDATE_PRESET = CANDIDATE_PRESET;

module.exports = Us30OpeningRangeFailedBreakoutFadeV3;
module.exports.US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3 = US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3;
module.exports.US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3_VERSION = US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3_VERSION;
