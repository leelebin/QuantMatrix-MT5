const IndexOpeningRangeMomentumBase = require('./IndexOpeningRangeMomentumBase');

const NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2 = 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2';
const NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2_VERSION = 2;
const CANDIDATE_PRESET = 'nas100_m15_m5_index_opening_range_momentum_v2_archive_rework';

const ARCHIVE_REWORK_DEFAULTS = Object.freeze({
  enabled: true,
  allowedUtcHours: [1, 3, 4, 5, 6, 7, 9, 18, 19, 20, 21, 23],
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
  maxDailyTrades: 0,
  maxDailyLosses: 0,
  maxConsecutiveLosses: 0,
  cooldownBarsAfterAnyExit: 16,
  cooldownBarsAfterSL: 96,
  blockNewsWindow: false,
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

class Nas100IndexOpeningRangeMomentumV2 extends IndexOpeningRangeMomentumBase {
  constructor() {
    super({
      name: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2,
      symbol: 'NAS100',
      description: 'NAS100 archive-rework opening-range momentum candidate. V2 avoids the V1 loss clusters around UTC 13-17, keeps the validated non-NY continuation hours, and uses a long post-SL cooldown instead of permanent loss-streak blocking.',
      candidatePreset: CANDIDATE_PRESET,
      setupType: 'nas100_index_opening_range_momentum_v2',
      spreadPointSize: 0.1,
      spreadMaxPoints: 45,
      minSignalScore: 55,
      allowedUtcHours: ARCHIVE_REWORK_DEFAULTS.allowedUtcHours,
    });
    this.defaultParameters = {
      ...super.getDefaultParameters(),
      ...cloneValue(ARCHIVE_REWORK_DEFAULTS),
      logicId: NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2,
      symbol: 'NAS100',
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
    };
    this.parameterSchema = withDefaultOverrides(this.parameterSchema, this.defaultParameters);
    this.allowLiveAnalysis = true;
    this.liveBlockedReason = `${NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2} requires manual review and explicit live flags before execution`;
  }

  getDefaultParameterSchema() {
    return cloneValue(this.parameterSchema);
  }

  getDefaultParameters() {
    return cloneValue(this.defaultParameters);
  }
}

Nas100IndexOpeningRangeMomentumV2.NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2 = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2;
Nas100IndexOpeningRangeMomentumV2.NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2_VERSION = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2_VERSION;
Nas100IndexOpeningRangeMomentumV2.CANDIDATE_PRESET = CANDIDATE_PRESET;
Nas100IndexOpeningRangeMomentumV2.ARCHIVE_REWORK_DEFAULTS = ARCHIVE_REWORK_DEFAULTS;

module.exports = Nas100IndexOpeningRangeMomentumV2;
module.exports.NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2 = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2;
module.exports.NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2_VERSION = NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2_VERSION;
module.exports.ARCHIVE_REWORK_DEFAULTS = ARCHIVE_REWORK_DEFAULTS;
